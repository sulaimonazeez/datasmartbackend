// ═══════════════════════════════════════════════════════════
// PayStar — ResellerTransaction Model
// All VTU transactions made through the reseller API.
// Scoped to resellerId — resellers never see each other's data.
// ═══════════════════════════════════════════════════════════

import mongoose from "mongoose";
import { registerModel } from "../admin/adminRegistry.js";

const resellerTransactionSchema = new mongoose.Schema(
  {
    // ── Reseller scoping (CRITICAL — never query without this) ──
    reseller: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "ResellerAccount",
      required: true,
      index: true,
    },

    // ── Service details ──────────────────────────────────────
    serviceType: {
      type: String,
      required: true,
      enum: ["data", "airtime", "cable", "electricity"],
    },

    // The reseller's customer phone / smart card / meter number
    recipient: {
      type: String,
      required: true,
    },

    // Provider plan ID (for data / cable)
    planId: {
      type: String,
      default: null,
    },

    // ── Pricing ───────────────────────────────────────────────
    // What the provider charges PayStar
    baseCost: {
      type: Number,
      required: true,
      min: 0,
    },

    // What the reseller was charged (baseCost + markup)
    amountCharged: {
      type: Number,
      required: true,
      min: 0,
    },

    // Reseller profit on this transaction
    profit: {
      type: Number,
      default: 0,
    },

    // ── Status lifecycle ──────────────────────────────────────
    // pending → processing → success | failed
    // "reconciling" is a transient claim-state used only by
    // cron/reconcileStuckResellerTransactions.js to atomically claim a
    // stuck transaction before refunding it, preventing two overlapping
    // cron runs from double-refunding the same one.
    status: {
      type: String,
      enum: ["pending", "processing", "reconciling", "success", "failed"],
      default: "pending",
      index: true,
    },

    message: {
      type: String,
      default: "",
    },

    // ── Idempotency ───────────────────────────────────────────
    // Reseller-provided idempotency key — prevents double-spend
    idempotencyKey: {
      type: String,
      required: true,
      unique: true,
      index: true,
    },

    // Internal PayStar reference
    reference: {
      type: String,
      required: true,
      unique: true,
      index: true,
    },

    // Provider's own reference (returned after external call)
    providerReference: {
      type: String,
      default: null,
    },

    // Raw response from provider (for debugging / disputes)
    providerResponse: {
      type: mongoose.Schema.Types.Mixed,
      default: {},
    },

    // Was a refund applied to the reseller wallet?
    refundApplied: {
      type: Boolean,
      default: false,
    },
  },
  { timestamps: true }
);

// Compound index: fast paginated queries per reseller
resellerTransactionSchema.index({ reseller: 1, createdAt: -1 });
resellerTransactionSchema.index({ reseller: 1, status: 1 });

const ResellerTransaction = mongoose.model(
  "ResellerTransaction",
  resellerTransactionSchema
);
registerModel("ResellerTransaction", ResellerTransaction);

export default ResellerTransaction;
