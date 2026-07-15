import { processStreakUpdate } from "./streakController.js";
import { validationResult } from "express-validator";
import { runPurchase } from "../services/transactionEngine.js";
import { purchaseData } from "../services/processData.js";
import DataPlan from "../models/DataPlan.js";
import { processSuccessfulPurchase } from "../services/referralService.js";
import { flagSuspiciousTransaction } from "../services/securityService.js";
import { emailReceiptIfSuccessful } from "../services/receiptService.js";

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
    const plan = await DataPlan.findOne({ serviceID: serviceId });
    if (!plan) {
      return res.status(404).json({ status: "error", message: "Plan not found" });
    }

    const idempotencyKey = req.headers["idempotency-key"] || req.body.idempotencyKey || undefined;

    const result = await runPurchase({
      userId: req.user.id,
      serviceType: "data",
      amount: plan.amount,
      phone: phoneNumber,
      planId: String(serviceId),
      idempotencyKey,
      referencePrefix: `data-${serviceId}`,
      providerCall: () => purchaseData(serviceId, phoneNumber),
      onSuccess: async (purchaseDoc) => {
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
