import mongoose from "mongoose";
import { registerModel } from "../admin/adminRegistry.js";

const PurchaseSchema = new mongoose.Schema(
  {
    user: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true,
    },

    serviceType: {
      type: String,
      required: true,
      enum: ["data", "airtime", "cable", "electricity", "exam"],
    },

    status: {
      type: String,
      enum: ["pending", "processing", "reconciling", "success", "failed", "reversed"],
      default: "pending",
    },

    idempotencyKey: {
      type: String,
    },

    message: {
      type: String,
      default: "",
    },

    clientReference: { type: String, index: true },
    reference: { type: String,
      required: true,
      unique: true,
    },

    amount: {
      type: Number,
      default: 0,
    },

    amountDebited: {
      type: Number,
      default: 0,
    },

    // NEW — the user's wallet balance immediately before this purchase's
    // debit. Captured for free at debit time (transactionEngine.js
    // already reads the post-debit balance from the atomic update; this
    // is just balance + amount, no extra DB read). Used by the admin
    // purchases dashboard to show "before → after" context on every row.
    balanceBefore: {
      type: Number,
      default: null,
    },

    // NEW — the user's wallet balance immediately after this purchase
    // was finalized (whether debited-and-kept on success, or refunded
    // back on failure). Same value transactionEngine.js already
    // computes as `newBalance` for the API response — just persisted
    // now instead of only being returned in-flight.
    balanceAfter: {
      type: Number,
      default: null,
    },

    phone: {
      type: String,
    },

    planId: {
      type: String,
    },

    responseData: {
      type: mongoose.Schema.Types.Mixed,
      default: {},
    },

    // Provider cost and profit for this purchase (recorded on success).
    costPrice: { type: Number, default: null },
    profit:    { type: Number, default: null },

    refundApplied: {
      type: Boolean,
      default: false,
    },
  },
  {
    timestamps: true,
  }
);

PurchaseSchema.index(
  { user: 1, idempotencyKey: 1 },
  { unique: true, partialFilterExpression: { idempotencyKey: { $type: "string" } } }
);

const Purchase = mongoose.model("Purchase", PurchaseSchema);

registerModel("Purchase", Purchase);

export default Purchase;
