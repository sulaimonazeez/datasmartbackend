// admin/promotionsAdminController.js
import Promotion from "../models/Promotion.js";
import Coupon from "../models/Coupon.js";
import CouponRedemption from "../models/CouponRedemption.js";

const VALID_PROMOTION_TYPES = [
  "percentage_discount",
  "fixed_discount",
  "cashback",
  "wallet_reward",
  "free_product",
];
const VALID_STATUSES = ["active", "paused", "expired", "scheduled"];
const VALID_SERVICES = ["airtime", "data", "cable", "electricity", "exam"];
const VALID_COUPON_TYPES = ["public", "user_specific", "single_use", "multi_use"];

// ── POST /admin/promotions ───────────────────────────────────────────
// Creates a Promotion and its first Coupon together in one request, so
// the admin never has to manually copy a Promotion _id into a separate
// Coupon form. Both are validated properly here — real enum checks,
// real arrays — unlike the generic model browser's plain text inputs.
export const createPromotionWithCoupon = async (req, res) => {
  try {
    const {
      name,
      type,
      value,
      maxDiscountAmount,
      applicableServices,
      startsAt,
      endsAt,
      minPurchaseAmount,
      maxPurchaseAmount,
      // coupon fields
      code,
      couponType,
      maxUses,
      maxUsesPerUser,
    } = req.body;

    if (!name || !type || value === undefined || !startsAt || !endsAt || !code) {
      return res.status(400).json({
        success: false,
        message: "name, type, value, startsAt, endsAt, and code are all required",
      });
    }
    if (!VALID_PROMOTION_TYPES.includes(type)) {
      return res.status(400).json({ success: false, message: `type must be one of: ${VALID_PROMOTION_TYPES.join(", ")}` });
    }
    if (applicableServices && !Array.isArray(applicableServices)) {
      return res.status(400).json({ success: false, message: "applicableServices must be an array" });
    }
    if (applicableServices?.some((s) => !VALID_SERVICES.includes(s))) {
      return res.status(400).json({ success: false, message: `applicableServices values must be from: ${VALID_SERVICES.join(", ")}` });
    }
    if (new Date(startsAt) >= new Date(endsAt)) {
      return res.status(400).json({ success: false, message: "endsAt must be after startsAt" });
    }

    const promotion = await Promotion.create({
      name,
      type,
      value: Number(value),
      maxDiscountAmount: maxDiscountAmount !== undefined && maxDiscountAmount !== "" ? Number(maxDiscountAmount) : null,
      applicableServices: applicableServices || [],
      status: "active",
      startsAt: new Date(startsAt),
      endsAt: new Date(endsAt),
      rules: {
        minPurchaseAmount: minPurchaseAmount ? Number(minPurchaseAmount) : 0,
        maxPurchaseAmount: maxPurchaseAmount ? Number(maxPurchaseAmount) : null,
      },
      createdBy: req.user.id,
    });

    const coupon = await Coupon.create({
      code: code.trim().toUpperCase(),
      promotion: promotion._id,
      couponType: VALID_COUPON_TYPES.includes(couponType) ? couponType : "public",
      maxUses: maxUses !== undefined && maxUses !== "" ? Number(maxUses) : null,
      maxUsesPerUser: maxUsesPerUser ? Number(maxUsesPerUser) : 1,
      status: "active",
    });

    return res.status(201).json({ success: true, promotion, coupon });
  } catch (error) {
    if (error.code === 11000) {
      return res.status(409).json({ success: false, message: "A coupon with this code already exists" });
    }
    console.error("Create promotion error:", error);
    return res.status(500).json({ success: false, message: "Server error creating promotion" });
  }
};

// ── GET /admin/promotions ────────────────────────────────────────────
// Lists every Promotion with its coupon(s) and redemption stats attached,
// so the admin sees performance at a glance without cross-referencing
// three separate collections manually.
export const listPromotions = async (req, res) => {
  try {
    const promotions = await Promotion.find().sort({ createdAt: -1 }).lean();

    const promotionIds = promotions.map((p) => p._id);
    const coupons = await Coupon.find({ promotion: { $in: promotionIds } }).lean();

    const couponIds = coupons.map((c) => c._id);
    const redemptionCounts = await CouponRedemption.aggregate([
      { $match: { coupon: { $in: couponIds } } },
      { $group: { _id: "$coupon", count: { $sum: 1 }, totalDiscount: { $sum: "$discountApplied" } } },
    ]);
    const redemptionMap = new Map(redemptionCounts.map((r) => [String(r._id), r]));

    const couponsByPromotion = new Map();
    for (const coupon of coupons) {
      const stats = redemptionMap.get(String(coupon._id));
      const enriched = {
        ...coupon,
        redemptionCount: stats?.count || 0,
        totalDiscountGiven: stats?.totalDiscount || 0,
      };
      const key = String(coupon.promotion);
      if (!couponsByPromotion.has(key)) couponsByPromotion.set(key, []);
      couponsByPromotion.get(key).push(enriched);
    }

    const mapped = promotions.map((p) => ({
      ...p,
      coupons: couponsByPromotion.get(String(p._id)) || [],
    }));

    return res.status(200).json({ success: true, promotions: mapped });
  } catch (error) {
    console.error("List promotions error:", error);
    return res.status(500).json({ success: false, message: "Server error fetching promotions" });
  }
};

// ── PUT /admin/promotions/:id ────────────────────────────────────────
// Safe, allowlisted edit for a Promotion — status changes (the actual
// pause/activate control) plus the core discount parameters. Does NOT
// allow changing `type` after creation, since that could silently
// reinterpret `value`/`maxDiscountAmount` in a way that breaks coupons
// already issued against this promotion.
export const updatePromotion = async (req, res) => {
  try {
    const { id } = req.params;
    const update = {};

    if (req.body.status !== undefined) {
      if (!VALID_STATUSES.includes(req.body.status)) {
        return res.status(400).json({ success: false, message: `status must be one of: ${VALID_STATUSES.join(", ")}` });
      }
      update.status = req.body.status;
    }
    if (req.body.name !== undefined) update.name = req.body.name;
    if (req.body.value !== undefined) update.value = Number(req.body.value);
    if (req.body.maxDiscountAmount !== undefined) {
      update.maxDiscountAmount = req.body.maxDiscountAmount === "" ? null : Number(req.body.maxDiscountAmount);
    }
    if (req.body.endsAt !== undefined) update.endsAt = new Date(req.body.endsAt);

    if (Object.keys(update).length === 0) {
      return res.status(400).json({ success: false, message: "No editable fields provided" });
    }

    const updated = await Promotion.findByIdAndUpdate(id, update, { new: true, runValidators: true });
    if (!updated) {
      return res.status(404).json({ success: false, message: "Promotion not found" });
    }

    return res.status(200).json({ success: true, promotion: updated });
  } catch (error) {
    console.error("Update promotion error:", error);
    return res.status(500).json({ success: false, message: "Server error updating promotion" });
  }
};

// ── PUT /admin/promotions/coupons/:id ────────────────────────────────
// Safe, allowlisted edit for a Coupon — mainly status (the pause control
// for an individual code, independent of pausing the whole promotion)
// and usage limits.
export const updateCoupon = async (req, res) => {
  try {
    const { id } = req.params;
    const update = {};

    if (req.body.status !== undefined) {
      if (!["active", "disabled", "expired"].includes(req.body.status)) {
        return res.status(400).json({ success: false, message: "Invalid coupon status" });
      }
      update.status = req.body.status;
    }
    if (req.body.maxUses !== undefined) {
      update.maxUses = req.body.maxUses === "" ? null : Number(req.body.maxUses);
    }
    if (req.body.maxUsesPerUser !== undefined) {
      update.maxUsesPerUser = Number(req.body.maxUsesPerUser);
    }

    if (Object.keys(update).length === 0) {
      return res.status(400).json({ success: false, message: "No editable fields provided" });
    }

    const updated = await Coupon.findByIdAndUpdate(id, update, { new: true, runValidators: true });
    if (!updated) {
      return res.status(404).json({ success: false, message: "Coupon not found" });
    }

    return res.status(200).json({ success: true, coupon: updated });
  } catch (error) {
    console.error("Update coupon error:", error);
    return res.status(500).json({ success: false, message: "Server error updating coupon" });
  }
};
