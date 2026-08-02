import { processStreakUpdate } from "./streakController.js";
import CablePlan from "../models/CablePlan.js";
import { runPurchase } from "../services/transactionEngine.js";
import { purchaseCable } from "../services/processCable.js";
import { processSuccessfulPurchase } from "../services/referralService.js";
import { flagSuspiciousTransaction } from "../services/securityService.js";
import { emailReceiptIfSuccessful } from "../services/receiptService.js";
import { resolveDiscount, recordRedemption, CouponValidationError } from "../services/couponService.js";

export const CablePayment = async (req, res) => {
  try {
    const { serviceID, cardNumber } = req.body;

    if (!serviceID || !cardNumber) {
      return res.status(400).json({ status: "error", message: "All fields are required" });
    }
    if (!/^\d{10,}$/.test(cardNumber)) {
      return res.status(400).json({ status: "error", message: "Invalid IUC / Card number" });
    }

    // Plan price resolved server-side, same as data — never trust a
    // client-supplied amount.
    const plan = await CablePlan.findOne({ serviceID });
    if (!plan) {
      return res.status(404).json({ status: "error", message: "No plan found" });
    }

    const { couponCode } = req.body;
    let finalAmount = plan.amount;
    let discountInfo = null;

    if (couponCode) {
      try {
        const resolved = await resolveDiscount({
          userId: req.user.id,
          couponCode,
          serviceType: "cable",
          amount: plan.amount,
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
      serviceType: "cable",
      amount: finalAmount,
      phone: cardNumber,
      planId: String(serviceID),
      idempotencyKey,
      referencePrefix: `cable-${serviceID}`,
      providerCall: (doc) => purchaseCable(serviceID, cardNumber, doc.reference),
      onSuccess: (purchaseDoc) => {
        processStreakUpdate(req.user.id, Number(plan.amount)).catch((err) => console.error("[streak] processStreakUpdate failed:", err.message));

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
          serviceType: "cable",
        }).catch((err) => console.error("[security] flagSuspiciousTransaction failed:", err.message));

        emailReceiptIfSuccessful({
          purchase: purchaseDoc.toObject(),
          user: { firstName: req.user.firstName, lastName: req.user.lastName, email: req.user.email },
        }).catch((err) => console.error("[receipt] emailReceiptIfSuccessful failed:", err.message));
      },
    });

    return res.status(result.httpStatus).json(result.body);
  } catch (error) {
    console.error("Cable payment error:", error);
    return res.status(500).json({ status: "error", message: "Server error, please try again", code: "SERVER_ERROR" });
  }
};
