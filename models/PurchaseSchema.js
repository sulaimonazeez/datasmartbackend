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
      default: "pending", // ✅ IMPORTANT FIX
    },

    // Client-supplied (or system-generated for cron jobs) idempotency key.
    // Combined with `user` below in a partial-unique index so the same
    // key can never create two purchase records for the same user, but
    // multiple docs with no key at all (legacy/older records) don't
    // collide with each other.
    idempotencyKey: {
      type: String,
    },

    message: {
      type: String,
      default: "", // ✅ avoid crash on pending
    },

    clientReference: { type: String, index: true },
  reference: { type: String,
      required: true,
      unique: true,
    },

    // ✅ NEW: store clean amount
    amount: {
      type: Number,
      default: 0,
    },

    // ✅ Already good
    amountDebited: {
      type: Number,
      default: 0,
    },

    // ✅ NEW: important for auto purchase + logs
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

    refundApplied: {
      type: Boolean,
      default: false,
    },
  },
  {
    timestamps: true,
  }
);

// Enforce "one purchase per idempotency key per user" at the DB level —
// this is the real backstop against duplicate charges from double-clicks,
// client retries, or two near-simultaneous requests racing each other.
// The partial filter means documents with no idempotencyKey (older records,
// or flows that don't supply one) never collide with each other.
PurchaseSchema.index(
  { user: 1, idempotencyKey: 1 },
  { unique: true, partialFilterExpression: { idempotencyKey: { $type: "string" } } }
);

const Purchase = mongoose.model("Purchase", PurchaseSchema);

registerModel("Purchase", Purchase);

export default Purchase;