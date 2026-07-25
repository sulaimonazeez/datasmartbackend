// services/couponService.js
//
// The two entry points the rest of the codebase needs:
//
//   resolveDiscount()  — called BEFORE runPurchase(), read-only. Validates
//                        a coupon code against a Promotion's rules and
//                        returns the discounted amount. Does NOT mutate
//                        anything — no uses are consumed here, because the
//                        purchase might still fail after this point, and a
//                        failed purchase must not burn a redemption.
//
//   recordRedemption() — called from onSuccess, AFTER runPurchase()
//                        confirms the purchase succeeded. This is the only
//                        place currentUses is incremented, and it's done
//                        atomically with the same $lt-guarded
//                        findOneAndUpdate pattern transactionEngine.js uses
//                        for Balance.balance, so two concurrent successful
//                        purchases using the same near-exhausted coupon
//                        can't both push it over its limit.
//
// Deliberately NOT using a Mongo session/transaction here the way
// transactionEngine.js does for the debit — recordRedemption runs from a
// fire-and-forget onSuccess hook, after the money has already moved. If
// this fails, the user still got their discount; we log and move on,
// matching how referral/security/receipt failures are already handled in
// airtimeController.js.

import Coupon from "../models/Coupon.js";
import Promotion from "../models/Promotion.js";
import CouponRedemption from "../models/CouponRedemption.js";

export class CouponValidationError extends Error {
  constructor(message, code) {
    super(message);
    this.code = code;
    this.httpStatus = 400;
  }
}

/**
 * Validate a coupon code against the purchase context and compute the
 * discounted amount. Read-only — call this BEFORE runPurchase().
 *
 * @param {Object} opts
 * @param {string} opts.userId
 * @param {string} opts.couponCode
 * @param {("airtime"|"data"|"cable"|"electricity")} opts.serviceType
 * @param {number} opts.amount - the amount BEFORE discount
 * @returns {Promise<{finalAmount:number, discountApplied:number, coupon:object, promotion:object}>}
 * @throws {CouponValidationError}
 */
export async function resolveDiscount({ userId, couponCode, serviceType, amount }) {
  if (!couponCode) {
    throw new CouponValidationError("No coupon code provided", "NO_COUPON");
  }

  const coupon = await Coupon.findOne({ code: couponCode.trim().toUpperCase() }).populate("promotion");

  if (!coupon) {
    throw new CouponValidationError("Invalid coupon code", "COUPON_NOT_FOUND");
  }
  if (coupon.status !== "active") {
    throw new CouponValidationError("This coupon is no longer active", "COUPON_INACTIVE");
  }

  const promotion = coupon.promotion;
  if (!promotion || promotion.status !== "active") {
    throw new CouponValidationError("This promotion is no longer active", "PROMOTION_INACTIVE");
  }

  const now = new Date();
  if (now < promotion.startsAt || now > promotion.endsAt) {
    throw new CouponValidationError("This promotion is not currently running", "PROMOTION_OUT_OF_WINDOW");
  }

  if (
    promotion.applicableServices.length > 0 &&
    !promotion.applicableServices.includes(serviceType)
  ) {
    throw new CouponValidationError(
      `This coupon does not apply to ${serviceType}`,
      "SERVICE_NOT_APPLICABLE"
    );
  }

  if (coupon.couponType === "user_specific" && String(coupon.assignedUser) !== String(userId)) {
    throw new CouponValidationError("This coupon is not assigned to your account", "COUPON_NOT_ASSIGNED");
  }

  const minPurchase = coupon.minPurchaseAmount ?? promotion.rules.minPurchaseAmount ?? 0;
  if (amount < minPurchase) {
    throw new CouponValidationError(
      `Minimum purchase for this coupon is ₦${minPurchase}`,
      "BELOW_MIN_PURCHASE"
    );
  }
  if (promotion.rules.maxPurchaseAmount && amount > promotion.rules.maxPurchaseAmount) {
    throw new CouponValidationError(
      `Maximum purchase for this coupon is ₦${promotion.rules.maxPurchaseAmount}`,
      "ABOVE_MAX_PURCHASE"
    );
  }

  // Total-usage check — read-only here; the authoritative, race-safe
  // enforcement happens atomically in recordRedemption() below. This
  // check just gives the user a fast, honest error before they complete
  // a purchase for a coupon that's very likely already exhausted.
  if (coupon.maxUses !== null && coupon.currentUses >= coupon.maxUses) {
    throw new CouponValidationError("This coupon has reached its usage limit", "COUPON_EXHAUSTED");
  }

  // Per-user usage check — how many times has THIS user already redeemed
  // THIS coupon, regardless of the total-usage counter.
  const userRedemptionCount = await CouponRedemption.countDocuments({ coupon: coupon._id, user: userId });
  if (userRedemptionCount >= coupon.maxUsesPerUser) {
    throw new CouponValidationError("You have already used this coupon", "USER_LIMIT_REACHED");
  }

  // ── Compute discount based on promotion type ──────────────────────────
  // Only percentage_discount is implemented in this first slice. Other
  // types throw explicitly rather than silently applying zero discount,
  // so a misconfigured promotion never results in a "coupon" that does
  // nothing.
  let discountApplied;
  if (promotion.type === "percentage_discount") {
    discountApplied = Math.round((amount * promotion.value) / 100);
    if (promotion.maxDiscountAmount !== null) {
      discountApplied = Math.min(discountApplied, promotion.maxDiscountAmount);
    }
  } else {
    throw new CouponValidationError(
      `Promotion type "${promotion.type}" is not yet supported`,
      "PROMOTION_TYPE_UNSUPPORTED"
    );
  }

  const finalAmount = Math.max(0, amount - discountApplied);

  return {
    finalAmount,
    discountApplied,
    originalAmount: amount,
    coupon,
    promotion,
  };
}

/**
 * Atomically record a redemption AFTER a purchase has succeeded. This is
 * the only place Coupon.currentUses is incremented. Call from onSuccess,
 * fire-and-forget, same as referral/security/receipt hooks.
 *
 * @param {Object} opts
 * @param {string} opts.couponId
 * @param {string} opts.userId
 * @param {string} opts.purchaseId
 * @param {number} opts.discountApplied
 * @param {number} opts.originalAmount
 * @param {number} opts.finalAmount
 * @param {string} [opts.idempotencyKey] - defaults to purchaseId, so a
 *   retried onSuccess hook for the same purchase can't double-record.
 */
export async function recordRedemption({
  couponId,
  userId,
  purchaseId,
  discountApplied,
  originalAmount,
  finalAmount,
  idempotencyKey,
}) {
  const dedupeKey = idempotencyKey || String(purchaseId);

  // Guard against double-recording for the same purchase first — cheap
  // check before touching the coupon's counters at all.
  const existing = await CouponRedemption.findOne({ idempotencyKey: dedupeKey });
  if (existing) {
    return existing;
  }

  // Atomic, race-condition-safe increment: only succeeds if maxUses is
  // null (unlimited) OR currentUses is still below it at write time —
  // not a stale read in app memory. Mirrors Balance.findOneAndUpdate's
  // { balance: { $gte: amount } } guard in transactionEngine.js, applied
  // to redemption counts instead of money.
  const updatedCoupon = await Coupon.findOneAndUpdate(
    {
      _id: couponId,
      $or: [{ maxUses: null }, { $expr: { $lt: ["$currentUses", "$maxUses"] } }],
    },
    { $inc: { currentUses: 1 } },
    { new: true }
  );

  if (!updatedCoupon) {
    // Coupon hit its limit in the gap between resolveDiscount() and now
    // (another concurrent redemption won the race). The purchase itself
    // already succeeded and the user already got their discount — we
    // don't reverse that. We just don't record a redemption count that
    // would overshoot the limit, and we log it for visibility.
    console.error(
      `[couponService] Redemption not recorded — coupon ${couponId} hit its usage limit concurrently (purchase ${purchaseId})`
    );
    return null;
  }

  return CouponRedemption.create({
    coupon: couponId,
    user: userId,
    purchase: purchaseId,
    discountApplied,
    originalAmount,
    finalAmount,
    idempotencyKey: dedupeKey,
  });
}
