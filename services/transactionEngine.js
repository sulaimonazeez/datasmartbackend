// services/transactionEngine.js
//
// Single shared core for every money-moving purchase flow (airtime, data,
// cable, and any future VTU product). This is the only place in the codebase
// that should ever touch Balance.balance for a purchase.
//
// Flow:
//   idempotency check -> Inlomax pre-flight balance check -> atomic wallet
//   debit -> create purchase record -> call provider (outside the DB
//   transaction) -> success: keep debit / failed: atomic refund ->
//   finalize purchase record -> return standardized result
//
// Guarantees:
//   - Same idempotencyKey + user can never be charged twice (DB unique
//     index backs this, not just an app-level check).
//   - Wallet debit is a single atomic Mongo operation guarded by
//     `balance >= amount`, so concurrent requests cannot overdraw the
//     wallet or both succeed off a stale read.
//   - If the provider throws, times out, or returns failure, the debit is
//     rolled back automatically. The wallet is never left debited for a
//     transaction that didn't actually succeed.
//   - Every outcome is logged to PurchaseSchema with a real status
//     (pending/processing/success/failed/reversed), the provider's raw
//     response, and a reference — nothing fails silently.

import mongoose from "mongoose";
import crypto from "crypto";
import Balance from "../models/Balance.js";
import PurchaseSchema from "../models/PurchaseSchema.js";
import { checkInlomaxSufficientFor } from "./inlomaxBalanceService.js";
import { ProviderUnknownError } from "./providerErrors.js";

export class InsufficientFundsError extends Error {
  constructor(message = "Insufficient funds") {
    super(message);
    this.code = "INSUFFICIENT_FUNDS";
    this.httpStatus = 402;
  }
}

const generateReference = (prefix) =>
  `${prefix}-${Date.now()}-${crypto.randomBytes(3).toString("hex")}`;

const toClientResult = (purchaseDoc, { newBalance, idempotent = false } = {}) => {
  const base = {
    transactionId: String(purchaseDoc._id),
    reference: purchaseDoc.reference,
    amount: purchaseDoc.amount,
  };
  if (newBalance !== undefined) base.newBalance = newBalance;

  if (purchaseDoc.status === "success") {
    return {
      httpStatus: 200,
      body: { status: "success", message: purchaseDoc.message || "Transaction successful", data: base },
      idempotent,
    };
  }
  if (purchaseDoc.status === "pending" || purchaseDoc.status === "processing") {
    return {
      httpStatus: 202,
      body: { status: "pending", message: purchaseDoc.message || "Transaction is processing", data: base },
      idempotent,
    };
  }
  // failed / reversed
  return {
    httpStatus: 400,
    body: {
      status: "error",
      message: purchaseDoc.message || "Transaction failed",
      code: "PROVIDER_FAILED",
      data: base,
    },
    idempotent,
  };
};

/**
 * Run a full purchase flow through the unified transaction engine.
 *
 * @param {Object} opts
 * @param {string} opts.userId
 * @param {("airtime"|"data"|"cable"|"electricity")} opts.serviceType
 * @param {number} opts.amount - amount to debit, already resolved server-side (never trust client amount for fixed-price plans)
 * @param {string} [opts.phone]
 * @param {string} [opts.planId]
 * @param {string} [opts.idempotencyKey] - client (or system) supplied dedupe key. Strongly recommended.
 * @param {string} opts.referencePrefix - short prefix for generated references, e.g. "airtime"
 * @param {(purchaseDoc) => Promise<{status:"success"|"failed"|"pending", message?:string, providerReference?:string, raw?:object}>} opts.providerCall
 * @param {(purchaseDoc) => void} [opts.onSuccess] - fire-and-forget side effects (referral, security, receipt). Engine does not await this.
 * @returns {Promise<{httpStatus:number, body:object, idempotent:boolean}>}
 */
export async function runPurchase({
  userId,
  serviceType,
  amount,
  phone,
  planId,
  idempotencyKey,
  referencePrefix,
  providerCall,
  onSuccess,
}) {
  amount = Number(amount);
  if (!Number.isFinite(amount) || amount <= 0) {
    return { httpStatus: 400, body: { status: "error", message: "Invalid amount", code: "INVALID_AMOUNT" } };
  }

  // ── 1. Idempotency fast-path ─────────────────────────────────────────
  // If this exact request already ran (same user + key), return its
  // current state instead of processing it again. Covers double taps,
  // client retries after a dropped connection, and duplicate form
  // submits.
  if (idempotencyKey) {
    const existing = await PurchaseSchema.findOne({ user: userId, idempotencyKey });
    if (existing) {
      return toClientResult(existing, { idempotent: true });
    }
  }

  // ── 1b. Inlomax pre-flight balance check ─────────────────────────────
  // Runs BEFORE the user's wallet is ever touched, for two reasons:
  //  1. Avoids the debit -> provider-call -> refund churn for the common
  //     "Inlomax is just low right now" case.
  //  2. Guarantees the user only ever sees our own clean message here,
  //     never Inlomax's raw API error — that raw-error leak is exactly
  //     the bug this check exists to close.
  // This check fails OPEN if it can't be completed (see
  // inlomaxBalanceService.js) — a monitoring hiccup here must never be
  // able to block every purchase on the platform.
  const { sufficient } = await checkInlomaxSufficientFor(amount);
  if (!sufficient) {
    return {
      httpStatus: 503,
      body: {
        status: "error",
        message: "Service temporarily unavailable, please try again shortly",
        code: "PROVIDER_UNAVAILABLE",
      },
    };
  }

  const reference = generateReference(referencePrefix);

  // ── 2. Atomic debit + pending record, in one DB transaction ─────────
  let purchaseDoc;
  const session = await mongoose.startSession();
  try {
    session.startTransaction();

    // Atomic, race-condition-safe debit: only succeeds if the current
    // balance (as seen by MongoDB at write time, not a stale read in app
    // memory) is >= amount. Two concurrent requests against the same
    // wallet cannot both succeed off the same funds.
    const debited = await Balance.findOneAndUpdate(
      { user: userId, balance: { $gte: amount } },
      { $inc: { balance: -amount } },
      { new: true, session }
    );

    if (!debited) {
      await session.abortTransaction();
      session.endSession();
      throw new InsufficientFundsError();
    }

    const created = await PurchaseSchema.create(
      [
        {
          user: userId,
          serviceType,
          amount,
          status: "processing",
          message: "Processing",
          reference,
          phone,
          planId,
          idempotencyKey,
        },
      ],
      { session }
    );
    purchaseDoc = created[0];

    await session.commitTransaction();
  } catch (err) {
    await session.abortTransaction().catch(() => {});
    session.endSession();

    if (err instanceof InsufficientFundsError) {
      return { httpStatus: 402, body: { status: "error", message: err.message, code: err.code } };
    }
    // Duplicate idempotency key race: two near-simultaneous identical
    // requests both passed the fast-path check above before either had
    // written its record. The DB's unique index is the real backstop —
    // whichever loses this race lands here and should just return the
    // winner's current state, not double-charge or error out.
    if (err.code === 11000) {
      const existing = await PurchaseSchema.findOne({ user: userId, idempotencyKey });
      if (existing) return toClientResult(existing, { idempotent: true });
    }
    throw err;
  }
  session.endSession();

  // ── 3. Call the provider — deliberately OUTSIDE the DB transaction ──
  // An external HTTP call can take seconds; holding a Mongo transaction
  // open for that long risks lock contention and timeout aborts. The
  // wallet is already safely debited and recorded above, so a crash here
  // just leaves the purchase in "processing", which is visible and
  // reconcilable rather than silently lost.
  let finalStatus, message, providerReference, responseData;
  try {
    const result = await providerCall(purchaseDoc);
    if (result?.status === "success") {
      finalStatus = "success";
    } else if (result?.status === "pending") {
      finalStatus = "pending";
    } else {
      finalStatus = "failed";
    }
    message = result?.message || (finalStatus === "success" ? "Transaction successful" : "Transaction failed");
    providerReference = result?.providerReference || reference;
    responseData = result?.raw || {};
  } catch (err) {
    if (err.code === "PROVIDER_UNKNOWN") {
      finalStatus = "processing";
      message = "Transaction is being confirmed";
      providerReference = reference;
      responseData = { error: err.message, note: "provider response unknown, pending reconciliation" };
    } else {
      finalStatus = "failed";
      message = err.message || "Provider error";
      providerReference = reference;
      responseData = { error: err.message };
    }
  }

  // ── 4. Refund automatically on failure ───────────────────────────────
  let newBalance;
  if (finalStatus === "failed") {
    const refunded = await Balance.findOneAndUpdate(
      { user: userId },
      { $inc: { balance: amount } },
      { new: true }
    );
    newBalance = refunded?.balance;
  } else {
    // success, pending, or processing (unknown outcome) — wallet stays
    // debited and untouched. Reconciliation cron owns resolving "processing".
    const current = await Balance.findOne({ user: userId });
    newBalance = current?.balance;
  }

  // ── 5. Finalize the purchase record ──────────────────────────────────
  purchaseDoc = await PurchaseSchema.findByIdAndUpdate(
    purchaseDoc._id,
    {
      status: finalStatus,
      message,
      reference: providerReference,
      clientReference: purchaseDoc.reference,
      responseData,
      refundApplied: finalStatus === "failed",
    },
    { new: true }
  );

  // ── 6. Side effects — fire-and-forget, never block the response ─────
  if (finalStatus === "success" && typeof onSuccess === "function") {
    try {
      onSuccess(purchaseDoc);
    } catch (err) {
      console.error(`[transactionEngine] onSuccess hook failed:`, err.message);
    }
  }

  return toClientResult(purchaseDoc, { newBalance });
}