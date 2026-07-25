// models/CouponRedemption.js
//
// One document per successful redemption. This is the audit trail —
// every fraud check ("has this user already used this coupon"), every
// analytics query ("most redeemed coupons", "total discount given out"),
// and every support investigation ("why did this user get a discount")
// reads from here rather than trying to reconstruct history from Coupon
// counters alone.
//
// The { coupon: 1, user: 1 } compound index below is what makes the
// per-user usage check a single indexed query, the same way
// { user: 1, idempotencyKey: 1 } powers PurchaseSchema's dedupe check.

import mongoose from "mongoose";
import { registerModel } from "../admin/adminRegistry.js";

const couponRedemptionSchema = new mongoose.Schema(
  {
    coupon: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Coupon",
      required: true,
      index: true,
    },
    user: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true,
    },
    // Links to the actual money-moving transaction this redemption applied
    // to. Null only in the brief window between reserving a redemption and
    // the purchase finishing — in this first slice we only ever create
    // this doc after the purchase succeeds, so it should always be set.
    purchase: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Purchase",
      default: null,
    },

    discountApplied: { type: Number, required: true },
    originalAmount: { type: Number, required: true },
    finalAmount: { type: Number, required: true },

    // Dedupe guard for the redemption-recording step itself, independent
    // of the purchase's own idempotencyKey — protects against the
    // onSuccess hook firing twice for the same purchase (e.g. a retry at
    // the infrastructure level).
    idempotencyKey: { type: String, default: null },
  },
  { timestamps: true }
);

// Powers "has user X already used coupon Y, and how many times" in one
// indexed query — the core per-user-limit fraud check.
couponRedemptionSchema.index({ coupon: 1, user: 1 });

const CouponRedemption = mongoose.model("CouponRedemption", couponRedemptionSchema);
registerModel("CouponRedemption", CouponRedemption);
export default CouponRedemption;
