// services/resellerTransactionEngine.js
//
// Reseller equivalent of services/transactionEngine.js (the engine the
// main user-facing purchase flows already use). Mirrors the same safety
// guarantees, adapted to ResellerAccount.walletBalance / totalProfit and
// the ResellerTransaction schema (baseCost / amountCharged / profit).
//
// Flow:
//   idempotency check -> atomic wallet debit (no Mongo transaction needed,
//   it's a single document) -> create transaction record (compensating
//   refund if this step loses an idempotency race) -> call provider
//   OUTSIDE any lock -> atomic finalize (refund on failure / credit
//   profit on success) -> return standardized result.
//
// This replaces the previous design in resellerTransactionController.js,
// which held a multi-document Mongo transaction open for the entire
// duration of the external provider call — risking the Vercel 60s
// function ceiling and Mongo's transaction lifetime limit, serializing a
// reseller's own concurrent requests against a single locked document,
// and (worst case) rolling back a debit even after a provider had
// already delivered the purchase to the customer.

import ResellerAccount from "../models/ResellerAccount.js";
import ResellerTransaction from "../models/ResellerTransaction.js";

export class InsufficientBalanceError extends Error {
  constructor(required, available) {
    super("Insufficient wallet balance");
    this.code = "INSUFFICIENT_BALANCE";
    this.httpStatus = 402;
    this.required = required;
    this.available = available;
  }
}

const generateReference = (serviceType) =>
  `RS-${serviceType.toUpperCase()}-${Date.now()}-${Math.random().toString(36).slice(2, 7).toUpperCase()}`;

const toClientResult = (tx, { idempotent = false } = {}) => {
  const statusCode =
    tx.status === "success" ? 200 : tx.status === "pending" ? 202 : tx.status === "processing" ? 202 : 400;
  return {
    httpStatus: idempotent ? 200 : statusCode,
    body: {
      success: tx.status !== "failed",
      status: tx.status.toUpperCase(),
      message: tx.message || (tx.status === "success" ? "Completed" : "Transaction failed"),
      reference: tx.reference,
      providerReference: tx.providerReference,
      ...(idempotent ? { idempotent: true } : {}),
    },
  };
};

/**
 * Run a full reseller purchase flow through the unified engine.
 *
 * @param {Object} opts
 * @param {string} opts.resellerId
 * @param {("data"|"airtime"|"cable"|"electricity")} opts.serviceType
 * @param {number} opts.baseCost - what the provider charges DataSmart
 * @param {number} opts.amountCharged - what the reseller is charged (baseCost + markup)
 * @param {string} opts.recipient - phone number / card number
 * @param {string} [opts.planId]
 * @param {string} opts.idempotencyKey - required; caller should validate presence before calling
 * @param {(txDoc) => Promise<{status:"success"|"failed"|"pending", message?:string, providerReference?:string, raw?:object}>} opts.providerCall
 * @returns {Promise<{httpStatus:number, body:object}>}
 */
export async function runResellerPurchase({
  resellerId,
  serviceType,
  baseCost,
  amountCharged,
  recipient,
  planId,
  idempotencyKey,
  providerCall,
}) {
  const profit = amountCharged - baseCost;

  // ── 1. Idempotency fast-path ─────────────────────────────────────────
  const existing = await ResellerTransaction.findOne({ reseller: resellerId, idempotencyKey });
  if (existing) {
    return toClientResult(existing, { idempotent: true });
  }

  // ── 2. Atomic debit — single document, no transaction needed ────────
  // Only succeeds if walletBalance >= amountCharged AT WRITE TIME, not a
  // stale read from app memory. Two concurrent requests cannot both
  // succeed off the same funds, and there's no lock held across the
  // provider call below because this operation already completed.
  const debited = await ResellerAccount.findOneAndUpdate(
    { _id: resellerId, walletBalance: { $gte: amountCharged } },
    { $inc: { walletBalance: -amountCharged } },
    { new: true }
  );

  if (!debited) {
    const current = await ResellerAccount.findById(resellerId).select("walletBalance").lean();
    throw new InsufficientBalanceError(amountCharged, current?.walletBalance ?? 0);
  }

  // ── 3. Create the transaction record ─────────────────────────────────
  const reference = generateReference(serviceType);
  let txDoc;
  try {
    txDoc = await ResellerTransaction.create({
      reseller: resellerId,
      serviceType,
      recipient,
      planId,
      baseCost,
      amountCharged,
      profit,
      status: "processing",
      message: "Processing",
      idempotencyKey,
      reference,
    });
  } catch (err) {
    // Duplicate idempotency key race: another request with the same key
    // won the create() before this one. We already debited above —
    // reverse that debit immediately (this is a fast, local, two-step
    // compensation, not a multi-second window) and return the winner's
    // result instead of double-charging or erroring out.
    await ResellerAccount.updateOne({ _id: resellerId }, { $inc: { walletBalance: amountCharged } });

    if (err.code === 11000) {
      const winner = await ResellerTransaction.findOne({ reseller: resellerId, idempotencyKey });
      if (winner) return toClientResult(winner, { idempotent: true });
    }
    throw err;
  }

  // ── 4. Call the provider — deliberately OUTSIDE any DB lock ─────────
  // The wallet is already safely debited and recorded above. A crash
  // here just leaves the transaction in "processing", which the
  // reconciliation cron can find and refund — it's never silently lost,
  // and nothing about this call can hold up another request from the
  // same reseller.
  let finalStatus, message, providerRef, providerResponse;
  try {
    const result = await providerCall(txDoc);
    const rawStatus = (result?.status || "failed").toLowerCase();
    finalStatus = rawStatus === "success" ? "success" : rawStatus === "pending" ? "pending" : "failed";
    message = result?.message || (finalStatus === "success" ? "Completed" : "Transaction failed");
    providerRef = result?.providerReference || reference;
    providerResponse = result?.raw || {};
  } catch (err) {
    finalStatus = "failed";
    message = err.message || "Provider error";
    providerRef = reference;
    providerResponse = { error: err.message };
  }

  // ── 5. Refund on failure / credit profit on success — both atomic ───
  if (finalStatus === "failed") {
    await ResellerAccount.updateOne({ _id: resellerId }, { $inc: { walletBalance: amountCharged } });
  } else if (finalStatus === "success") {
    await ResellerAccount.updateOne({ _id: resellerId }, { $inc: { totalProfit: profit } });
  }
  // "pending": wallet stays debited; reconciliation/webhook resolves it later.

  // ── 6. Finalize the transaction record ───────────────────────────────
  txDoc = await ResellerTransaction.findByIdAndUpdate(
    txDoc._id,
    {
      status: finalStatus,
      message,
      providerReference: providerRef,
      providerResponse,
      refundApplied: finalStatus === "failed",
    },
    { new: true }
  );

  return toClientResult(txDoc);
}
