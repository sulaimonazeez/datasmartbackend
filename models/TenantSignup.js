import mongoose from "mongoose";
import { registerModel } from "../admin/adminRegistry.js";

// One row per "pay first" signup attempt.
// Nothing real (reseller account, tenant) exists until the payment is verified with PayVessel.
const tenantSignupSchema = new mongoose.Schema(
  {
    reference:   { type: String, required: true, unique: true }, // ours, sent to PayVessel
    providerRef: { type: String, default: "", index: true },     // PayVessel's transaction_ref
    checkoutUrl: { type: String, default: "" },

    // pending -> paid (verified) -> fulfilled. failed / needs_review wait for a human.
    status: {
      type: String,
      enum: ["pending", "paid", "fulfilled", "failed", "needs_review"],
      default: "pending",
      index: true,
    },
    note: { type: String, default: "" },

    businessName: { type: String, required: true, trim: true, maxlength: 120 },
    ownerName:    { type: String, required: true, trim: true, maxlength: 100 },
    email:        { type: String, required: true, lowercase: true, trim: true, index: true },
    phone:        { type: String, required: true, trim: true },
    passwordHash: { type: String, required: true, select: false },

    amount:    { type: Number, required: true, min: 0 },
    paidAt:    { type: Date },
    lockUntil: { type: Date, default: null },
    confirmedBy: { type: String, default: "" }, // set when an admin confirmed the payment by hand
    reseller:  { type: mongoose.Schema.Types.ObjectId, ref: "ResellerAccount" },
    expiresAt: { type: Date, default: () => new Date(Date.now() + 7 * 24 * 60 * 60 * 1000) },
  },
  { timestamps: true }
);

// Unpaid attempts clean themselves up after 7 days; paid and fulfilled rows are kept.
tenantSignupSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0, partialFilterExpression: { status: "pending" } });

const TenantSignup = mongoose.model("TenantSignup", tenantSignupSchema);
registerModel("TenantSignup", TenantSignup);
export default TenantSignup;
