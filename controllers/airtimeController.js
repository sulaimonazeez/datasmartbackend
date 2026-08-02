import { processStreakUpdate } from "./streakController.js";
import { validationResult } from "express-validator";
import { runPurchase } from "../services/transactionEngine.js";
import { purchaseAirtime } from "../services/processAirtime.js";
import { processSuccessfulPurchase } from "../services/referralService.js";
import { flagSuspiciousTransaction } from "../services/securityService.js";
import { emailReceiptIfSuccessful } from "../services/receiptService.js";
import { resolveDiscount, recordRedemption, CouponValidationError } from "../services/couponService.js";

const NETWORK_SERVICE_IDS = { mtn: 1, airtel: 2, glo: 3 };

export const AirtimePurchase = async (req, res) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({ status: "error", message: "Validation failed", errors: errors.array() });
    }

    if (!req.user?.id) {
      return res.status(401).json({ status: "error", message: "Unauthorized" });
    }

    const { network, phoneNumber, amount } = req.body;
    const serviceId = NETWORK_SERVICE_IDS[network];
    if (!serviceId) {
      return res.status(400).json({ status: "error", message: "Unsupported network" });
    }

    const { couponCode } = req.body;
    let finalAmount = Number(amount);
    let discountInfo = null;

    if (couponCode) {
      try {
        const resolved = await resolveDiscount({
          userId: req.user.id,
          couponCode,
          serviceType: "airtime",
          amount: Number(amount),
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

    // Idempotency key: client should send one per purchase attempt via the
    // Idempotency-Key header (falls back to body field for older clients).
    // Without one, duplicate-protection still works for everything except
    // identical-instant double submits, which is why the frontend sends it.
    const idempotencyKey = req.headers["idempotency-key"] || req.body.idempotencyKey || undefined;

    const result = await runPurchase({
      userId: req.user.id,
      serviceType: "airtime",
      amount: finalAmount,
      phone: phoneNumber,
      planId: String(serviceId),
      idempotencyKey,
      referencePrefix: `airtime-${serviceId}`,
      providerCall: (doc) => purchaseAirtime(serviceId, phoneNumber, finalAmount, doc.reference),
      onSuccess: async (purchaseDoc) => {
        const streakResult = await processStreakUpdate(req.user.id, Number(amount)).catch((err) => {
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
          amount: Number(amount),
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
          amount: Number(amount),
          purchaseId: purchaseDoc._id,
          serviceType: "airtime",
        }).catch((err) => console.error("[security] flagSuspiciousTransaction failed:", err.message));

        emailReceiptIfSuccessful({
          purchase: purchaseDoc.toObject(),
          user: { firstName: req.user.firstName, lastName: req.user.lastName, email: req.user.email },
        }).catch((err) => console.error("[receipt] emailReceiptIfSuccessful failed:", err.message));
      },
    });

    return res.status(result.httpStatus).json(result.body);
  } catch (err) {
    // Note: this only catches genuine server errors (DB down, bug, etc.)
    // — never a 401, since that incorrectly triggers the frontend's
    // session-expired logout for what is just a failed purchase. Only
    // the auth middleware should ever return 401.
    console.error("Airtime purchase error:", err);
    return res.status(500).json({ status: "error", message: "Server error, please try again", code: "SERVER_ERROR" });
  }
};
