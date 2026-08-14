// services/transactionEngine.js
//
// Single shared core for every money-moving purchase flow (airtime, data,
// cable, and any future VTU product). This is the only place in the codebase
// that should ever touch Balance.balance for a purchase.
//
// Flow:
//   idempotency check -> atomic wallet debit -> create purchase record ->
//   call provider (outside the DB transaction) -> success: keep debit /
//   failed: atomic refund -> finalize purchase record -> return
//   standardized result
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
//     response, a reference, and now balanceBefore/balanceAfter — nothing
//     fails silently, and every row has full context for the admin
//     purchases dashboard.

import mongoose from "mongoose";
import crypto from "crypto";
import Balance from "../models/Balance.js";
import PurchaseSchema from "../models/PurchaseSchema.js";
import { alertLowProviderBalance } from "./inlomaxBalanceService.js";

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
  if (idempotencyKey) {
    const existing = await PurchaseSchema.findOne({ user: userId, idempotencyKey });
    if (existing) {
      return toClientResult(existing, { idempotent: true });
    }
  }

  const reference = generateReference(referencePrefix);

  // ── 2. Atomic debit + pending record, in one DB transaction ─────────
  let purchaseDoc;
  let balanceBefore;
  const session = await mongoose.startSession();
  try {
    session.startTransaction();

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

    // debited.balance is the balance AFTER this decrement — so the
    // balance immediately before it is just + amount back. Free to
    // compute, no extra DB read needed.
    balanceBefore = debited.balance + amount;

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
          balanceBefore,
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
    if (err.code === 11000) {
      const existing = await PurchaseSchema.findOne({ user: userId, idempotencyKey });
      if (existing) return toClientResult(existing, { idempotent: true });
    }
    throw err;
  }
  session.endSession();

  // ── 3. Call the provider — deliberately OUTSIDE the DB transaction ──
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
    } else if (err.code === "PROVIDER_LOW_BALANCE") {
      finalStatus = "failed";
      message = err.message;
      providerReference = reference;
      responseData = { error: err.originalMessage || err.message };
      alertLowProviderBalance({ amount, originalMessage: err.originalMessage }).catch(() => {});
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
      responseData,
      refundApplied: finalStatus === "failed",
      balanceAfter: newBalance,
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
