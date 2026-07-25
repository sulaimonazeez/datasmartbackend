// controllers/examController.js
import crypto from "crypto";
import { runPurchase } from "../services/transactionEngine.js";
import { purchaseExamPins } from "../services/processExam.js";
import { getExamPlanByCode } from "../config/examPlans.js";
import { processSuccessfulPurchase } from "../services/referralService.js";
import { flagSuspiciousTransaction } from "../services/securityService.js";
import { emailReceiptIfSuccessful } from "../services/receiptService.js";
import { resolveDiscount, recordRedemption, CouponValidationError } from "../services/couponService.js";

const MIN_QTY = 1;
const MAX_QTY = 10;

export const ExamPinPurchase = async (req, res) => {
  try {
    const { exam, quantity } = req.body;

    if (!exam || !quantity) {
      return res.status(400).json({ status: "error", message: "Exam type and quantity are required" });
    }

    const numericQty = Number(quantity);
    if (!Number.isInteger(numericQty) || numericQty < MIN_QTY || numericQty > MAX_QTY) {
      return res.status(400).json({ status: "error", message: `Quantity must be between ${MIN_QTY} and ${MAX_QTY}` });
    }

    const examPlan = getExamPlanByCode(exam);
    if (!examPlan) {
      return res.status(400).json({ status: "error", message: "Unknown exam type" });
    }

    // Price resolved server-side, same as cable — never trust a
    // client-supplied amount for a fixed-price plan.
    const amount = examPlan.amount * numericQty;

    const { couponCode } = req.body;
    let finalAmount = amount;
    let discountInfo = null;

    if (couponCode) {
      try {
        const resolved = await resolveDiscount({
          userId: req.user.id,
          couponCode,
          serviceType: "exam",
          amount,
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
    const requestId = crypto.randomUUID();

    const result = await runPurchase({
      userId: req.user.id,
      serviceType: "exam", // NOTE: confirm this matches an enum value your models accept — see note below
      amount: finalAmount,
      planId: String(examPlan.serviceID),
      idempotencyKey,
      referencePrefix: `exam-${examPlan.code}`,
      providerCall: () => purchaseExamPins(examPlan.serviceID, numericQty, requestId),
      onSuccess: (purchaseDoc) => {
        processSuccessfulPurchase({
          userId: req.user.id,
          amount,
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
          amount,
          purchaseId: purchaseDoc._id,
          serviceType: "exam",
        }).catch((err) => console.error("[security] flagSuspiciousTransaction failed:", err.message));

        emailReceiptIfSuccessful({
          purchase: purchaseDoc.toObject(),
          user: { firstName: req.user.firstName, lastName: req.user.lastName, email: req.user.email },
        }).catch((err) => console.error("[receipt] emailReceiptIfSuccessful failed:", err.message));
      },
    });

    return res.status(result.httpStatus).json(result.body);
  } catch (error) {
    console.error("Exam pin purchase error:", error);
    return res.status(500).json({ status: "error", message: "Server error, please try again", code: "SERVER_ERROR" });
  }
};