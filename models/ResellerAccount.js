import mongoose from "mongoose";
import bcrypt from "bcryptjs";
import { registerModel } from "../admin/adminRegistry.js";

const markupRuleSchema = new mongoose.Schema(
  {
    serviceType:   { type: String, enum: ["data","airtime","cable","electricity"], required: true },
    flatMarkup:    { type: Number, default: 0, min: 0 },
    percentMarkup: { type: Number, default: 0, min: 0, max: 100 },
  },
  { _id: false }
);

// Virtual account details returned from Payvessel
const virtualAccountSchema = new mongoose.Schema(
  {
    accountNumber: { type: String, default: "" },
    accountName:   { type: String, default: "" },
    bankName:      { type: String, default: "" },
    bankCode:      { type: String, default: "" },
    reference:     { type: String, default: "" },
    createdAt:     { type: Date },
  },
  { _id: false }
);

const resellerAccountSchema = new mongoose.Schema(
  {
    businessName: { type: String, required: true, trim: true, maxlength: 120 },
    ownerName:    { type: String, required: true, trim: true, maxlength: 100 },
    email:        { type: String, required: true, unique: true, lowercase: true, trim: true },
    phone:        { type: String, required: true, trim: true },
    // Password for dashboard login (hashed)
    password:     { type: String, required: true, select: false },

    status: {
      type: String,
      enum: ["pending","active","suspended","blocked"],
      default: "pending",
      index: true,
    },
    suspendedReason: { type: String, default: "" },

    walletBalance: { type: Number, default: 0, min: 0 },
    totalProfit:   { type: Number, default: 0, min: 0 },
    markupRules:   { type: [markupRuleSchema], default: [] },

    // Payvessel virtual account — generated on registration
    virtualAccount: { type: virtualAccountSchema, default: null },

    // Track last wallet credit for idempotency display
    lastFundingRef: { type: String, default: "" },

    adminNote:      { type: String, default: "" },
    approvedAt:     { type: Date },
    approvedBy:     { type: mongoose.Schema.Types.ObjectId, ref: "User" },

    // Failed login tracking
    failedLoginCount: { type: Number, default: 0 },
    lockedUntil:      { type: Date, default: null },
  },
  { timestamps: true }
);

// Password hashing
resellerAccountSchema.pre("save", async function (next) {
  if (!this.isModified("password")) return next();
  this.password = await bcrypt.hash(this.password, 12);
  next();
});

resellerAccountSchema.methods.comparePassword = async function (plain) {
  return bcrypt.compare(plain, this.password);
};

resellerAccountSchema.methods.getMarkup = function (serviceType) {
  const rule = this.markupRules.find(r => r.serviceType === serviceType);
  return rule || { flatMarkup: 0, percentMarkup: 0 };
};

resellerAccountSchema.methods.computePrice = function (serviceType, baseCost) {
  const rule = this.getMarkup(serviceType);
  return Math.round((baseCost + rule.flatMarkup + (rule.percentMarkup / 100) * baseCost) * 100) / 100;
};

resellerAccountSchema.methods.isLocked = function () {
  return this.lockedUntil && this.lockedUntil > new Date();
};

resellerAccountSchema.index({ email: 1 });

const ResellerAccount = mongoose.model("ResellerAccount", resellerAccountSchema);
registerModel("ResellerAccount", ResellerAccount);
export default ResellerAccount;
