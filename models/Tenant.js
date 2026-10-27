import mongoose from "mongoose";
import { registerModel } from "../admin/adminRegistry.js";

const tenantSchema = new mongoose.Schema(
  {
    reseller: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "ResellerAccount",
      required: true,
      unique: true, // one brand per reseller account (relax later if needed)
    },

    // awaiting_payment -> details -> credentials -> live
    status: {
      type: String,
      enum: ["awaiting_payment", "details", "credentials", "live", "suspended"],
      default: "awaiting_payment",
      index: true,
    },

    setupFee: {
      amount:    { type: Number, default: 0, min: 0 },
      reference: { type: String, default: "" },
      paidAt:    { type: Date },
    },

    brandName:       { type: String, trim: true, maxlength: 80, default: "" },
    slug:            { type: String, trim: true, lowercase: true, maxlength: 30, unique: true, sparse: true },
    customDomain:    { type: String, trim: true, lowercase: true, unique: true, sparse: true },
    logoUrl:         { type: String, trim: true, default: "" },
    primaryColor:    { type: String, trim: true, default: "#0f766e", match: /^#[0-9a-fA-F]{6}$/ },
    supportWhatsApp: { type: String, trim: true, default: "" },
    supportEmail:    { type: String, trim: true, lowercase: true, default: "" },

    suspendedReason: { type: String, default: "" },
  },
  { timestamps: true }
);

const Tenant = mongoose.model("Tenant", tenantSchema);
registerModel("Tenant", Tenant);
export default Tenant;
