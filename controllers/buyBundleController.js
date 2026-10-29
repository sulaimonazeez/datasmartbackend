import { processStreakUpdate } from "./streakController.js";
import { validationResult } from "express-validator";
import { runPurchase } from "../services/transactionEngine.js";
import { purchaseData } from "../services/processData.js";
import DataPlan from "../models/DataPlan.js";
import Purchase from "../models/PurchaseSchema.js";
import { getSellingPrice } from "../services/pricingService.js";
import { processSuccessfulPurchase } from "../services/referralService.js";
import { flagSuspiciousTransaction } from "../services/securityService.js";
import { emailReceiptIfSuccessful } from "../services/receiptService.js";
import { resolveDiscount, recordRedemption, CouponValidationError } from "../services/couponService.js";

export const BuyBundle = async (req, res) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({ status: "error", message: "Validation failed", errors: errors.array() });
    }

    const { serviceId, phoneNumber } = req.body;

    // Plan price is always resolved server-side from the authoritative
    // DataPlan record — never trust a client-supplied amount for a
    // fixed-price plan.
    const plan = await DataPlan.findOne({ serviceID: serviceId }).lean();
    if (!plan) {
      return res.status(404).json({ status: "error", message: "Plan not found" });
    }

    const { couponCode } = req.body;
    // plan.amount is the provider's cost (kept fresh by the plan-sync cron).
    // What the customer pays = cost + the admin-set margin rule (services/pricingService.js).
    const costPrice = plan.amount;
    plan.amount = await getSellingPrice(plan); // plain object, in-memory only, never saved
    let finalAmount = plan.amount;
    let discountInfo = null;

    if (couponCode) {
      try {
        const resolved = await resolveDiscount({
          userId: req.user.id,
          couponCode,
          serviceType: "data",
          amount: finalAmount,
        });
        finalAmount = resolved.finalAmount;
        discountInfo = {
          couponId: resolved.coupon._id,
          discountApplied: resolved.discountApplied,
          originalAmount: resolved.originalAmount,
          finalAmount: resolved.finalAmount,
        };
      } catch (err) {
        if (err instanceof CouponValidationError) {
          return res.status(err.httpStatus).json({ status: "error", message: err.message, code: err.code });
        }
        throw err;
      }
    }

    const idempotencyKey = req.headers["idempotency-key"] || req.body.idempotencyKey || undefined;

    const result = await runPurchase({
      userId: req.user.id,
      serviceType: "data",
      amount: finalAmount,
      phone: phoneNumber,
      planId: String(serviceId),
      idempotencyKey,
      referencePrefix: `data-${serviceId}`,
      providerCall: (doc) => purchaseData(serviceId, phoneNumber, doc.reference),
      onSuccess: async (purchaseDoc) => {
        // Snapshot cost and profit for this sale
        Purchase.updateOne(
          { _id: purchaseDoc._id },
          { $set: { costPrice, profit: Math.round((finalAmount - costPrice) * 100) / 100 } }
        ).catch((err) => console.error("[pricing] profit record failed:", err.message));

        // Streak update — capture result to include in response
        const streakResult = await processStreakUpdate(req.user.id, Number(plan.amount)).catch((err) => {
          console.error("[streak] processStreakUpdate failed:", err.message);
          return null;
        });
        if (streakResult && result.body?.data) {
          result.body.data.streakDay      = streakResult.streakDay;
          result.body.data.streakComplete = streakResult.streakComplete;
          result.body.data.pendingRewards = streakResult.pendingRewards;
        }

        processSuccessfulPurchase({
          userId: req.user.id,
          amount: Number(plan.amount),
          purchaseId: purchaseDoc._id,
        }).catch((err) => console.error("[referral] processSuccessfulPurchase failed:", err.message));

        if (discountInfo) {
          recordRedemption({
            couponId: discountInfo.couponId,
            userId: req.user.id,
            purchaseId: purchaseDoc._id,
            discountApplied: discountInfo.discountApplied,
            originalAmount: discountInfo.originalAmount,
            finalAmount: discountInfo.finalAmount,
          }).catch((err) => console.error("[coupon] recordRedemption failed:", err.message));
        }

        flagSuspiciousTransaction({
          userId: req.user.id,
          amount: Number(plan.amount),
          purchaseId: purchaseDoc._id,
          serviceType: "data",
        }).catch((err) => console.error("[security] flagSuspiciousTransaction failed:", err.message));

        emailReceiptIfSuccessful({
          purchase: purchaseDoc.toObject(),
          user: { firstName: req.user.firstName, lastName: req.user.lastName, email: req.user.email },
        }).catch((err) => console.error("[receipt] emailReceiptIfSuccessful failed:", err.message));
      },
    });

    return res.status(result.httpStatus).json(result.body);
  } catch (err) {
    console.error("❌ BuyBundle Error:", err.message);
    return res.status(500).json({ status: "error", message: "Server error, please try again", code: "SERVER_ERROR" });
  }
};
