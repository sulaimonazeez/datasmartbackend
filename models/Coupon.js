// models/Coupon.js
//
// A Coupon is the redeemable code a user actually enters. It points at a
// Promotion (which defines WHAT discount) and carries its own usage limits
// (HOW MANY TIMES it can be used, by whom). Keeping these separate means
// one Promotion can back many coupon codes (e.g. bulk-generated referral
// coupons) without duplicating the discount definition.
//
// currentUses is only ever mutated via the atomic findOneAndUpdate guard
// in couponService.js — the same $gte/$lt-guarded pattern transactionEngine.js
// already uses for Balance.balance, applied here to redemption counts
// instead of money. Never increment this field with a plain save().

import mongoose from "mongoose";
import { registerModel } from "../admin/adminRegistry.js";

const couponSchema = new mongoose.Schema(
  {
    code: {
      type: String,
      required: true,
      unique: true,
      uppercase: true,
      trim: true,
      index: true,
    },

    promotion: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Promotion",
      required: true,
      index: true,
    },

    couponType: {
      type: String,
      enum: ["public", "user_specific", "single_use", "multi_use"],
      default: "public",
    },

    // null = unlimited total redemptions across all users
    maxUses: { type: Number, default: null },
    currentUses: { type: Number, default: 0 },

    // Per-user cap — e.g. 1 means each user can redeem this code once,
    // even if maxUses (total) allows many more redemptions overall.
    maxUsesPerUser: { type: Number, default: 1 },

    // Only set (and enforced) when couponType === "user_specific"
    assignedUser: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },

    // Overrides Promotion.rules.minPurchaseAmount if set — lets the same
    // Promotion back coupons with different thresholds if ever needed.
    minPurchaseAmount: { type: Number, default: null },

    status: {
      type: String,
      enum: ["active", "disabled", "expired"],
      default: "active",
      index: true,
    },
  },
  { timestamps: true }
);

const Coupon = mongoose.model("Coupon", couponSchema);
registerModel("Coupon", Coupon);
export default Coupon;
