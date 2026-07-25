// controllers/couponPreviewController.js
//
// Read-only preview endpoint for the frontend. Calls the exact same
// resolveDiscount() used by every purchase controller, so the discount
// shown here is guaranteed to match what actually gets applied at
// purchase time — no separate "preview calculation" to drift out of sync
// with the real one. Zero side effects: no coupon counters are touched,
// no redemption is recorded. That only ever happens in recordRedemption(),
// called from a purchase's onSuccess hook after money has actually moved.

import { resolveDiscount, CouponValidationError } from "../services/couponService.js";

// ── POST /api/coupons/preview ───────────────────────────────────────
// Body: { couponCode, serviceType, amount }
export const previewCoupon = async (req, res) => {
  try {
    const { couponCode, serviceType, amount } = req.body;

    if (!couponCode || !serviceType || amount === undefined) {
      return res.status(400).json({
        status: "error",
        message: "couponCode, serviceType, and amount are required",
      });
    }

    const numericAmount = Number(amount);
    if (!Number.isFinite(numericAmount) || numericAmount <= 0) {
      return res.status(400).json({ status: "error", message: "Invalid amount" });
    }

    const resolved = await resolveDiscount({
      userId: req.user.id,
      couponCode,
      serviceType,
      amount: numericAmount,
    });

    return res.status(200).json({
      status: "success",
      data: {
        valid: true,
        originalAmount: resolved.originalAmount,
        discountApplied: resolved.discountApplied,
        finalAmount: resolved.finalAmount,
        promotionName: resolved.promotion.name,
      },
    });
  } catch (err) {
    if (err instanceof CouponValidationError) {
      return res.status(err.httpStatus).json({
        status: "error",
        message: err.message,
        code: err.code,
      });
    }
    console.error("Coupon preview error:", err);
    return res.status(500).json({ status: "error", message: "Server error validating coupon" });
  }
};
