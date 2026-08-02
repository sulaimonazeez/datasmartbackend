import { processStreakUpdate } from "./streakController.js";
// controllers/electricityController.js
import crypto from "crypto";
import { runPurchase } from "../services/transactionEngine.js";
import { payElectricity } from "../services/processElectricity.js";
import { getDiscoByCode } from "../config/electricityDiscos.js";
import { processSuccessfulPurchase } from "../services/referralService.js";
import { flagSuspiciousTransaction } from "../services/securityService.js";
import { emailReceiptIfSuccessful } from "../services/receiptService.js";
import { resolveDiscount, recordRedemption, CouponValidationError } from "../services/couponService.js";

const MIN_AMOUNT = 500;
const MAX_AMOUNT = 100_000;

export const ElectricityPayment = async (req, res) => {
  try {
    const { disco, meterNum, meterType, amount } = req.body;

    if (!disco || !meterNum || !meterType || !amount) {
      return res.status(400).json({ status: "error", message: "All fields are required" });
    }
    if (![1, 2].includes(Number(meterType))) {
      return res.status(400).json({ status: "error", message: "meterType must be 1 (prepaid) or 2 (postpaid)" });
    }
    if (!/^\d{10,}$/.test(meterNum)) {
      return res.status(400).json({ status: "error", message: "Invalid meter number" });
    }

    const numericAmount = Number(amount);
    if (!Number.isFinite(numericAmount) || numericAmount < MIN_AMOUNT || numericAmount > MAX_AMOUNT) {
      return res.status(400).json({
        status: "error",
        message: `Amount must be between ₦${MIN_AMOUNT} and ₦${MAX_AMOUNT}`,
      });
    }

    const discoEntry = getDiscoByCode(disco);
    if (!discoEntry) {
      return res.status(400).json({ status: "error", message: "Unknown disco" });
    }

    const { couponCode } = req.body;
    let finalAmount = numericAmount;
    let discountInfo = null;

    if (couponCode) {
      try {
        const resolved = await resolveDiscount({
          userId: req.user.id,
          couponCode,
          serviceType: "electricity",
          amount: numericAmount,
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
    // requestId now comes from purchaseDoc.reference

    const result = await runPurchase({
      userId: req.user.id,
      serviceType: "electricity",
      amount: finalAmount,
      phone: meterNum, // reusing the engine's generic "phone" field for the meter number
      planId: String(discoEntry.serviceID),
      idempotencyKey,
      referencePrefix: `electricity-${discoEntry.code}`,
      providerCall: (doc) => payElectricity(discoEntry.serviceID, meterNum, Number(meterType), finalAmount, doc.reference),
      onSuccess: (purchaseDoc) => {
        processStreakUpdate(req.user.id, numericAmount).catch((err) => console.error("[streak] processStreakUpdate failed:", err.message));

        processSuccessfulPurchase({
          userId: req.user.id,
          amount: numericAmount,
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
          amount: numericAmount,
          purchaseId: purchaseDoc._id,
          serviceType: "electricity",
        }).catch((err) => console.error("[security] flagSuspiciousTransaction failed:", err.message));

        emailReceiptIfSuccessful({
          purchase: purchaseDoc.toObject(),
          user: { firstName: req.user.firstName, lastName: req.user.lastName, email: req.user.email },
        }).catch((err) => console.error("[receipt] emailReceiptIfSuccessful failed:", err.message));
      },
    });

    return res.status(result.httpStatus).json(result.body);
  } catch (error) {
    console.error("Electricity payment error:", error);
    return res.status(500).json({ status: "error", message: "Server error, please try again", code: "SERVER_ERROR" });
  }
};