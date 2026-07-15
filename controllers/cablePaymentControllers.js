import { processStreakUpdate } from "./streakController.js";
import CablePlan from "../models/CablePlan.js";
import { runPurchase } from "../services/transactionEngine.js";
import { purchaseCable } from "../services/processCable.js";
import { processSuccessfulPurchase } from "../services/referralService.js";
import { flagSuspiciousTransaction } from "../services/securityService.js";
import { emailReceiptIfSuccessful } from "../services/receiptService.js";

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

    const idempotencyKey = req.headers["idempotency-key"] || req.body.idempotencyKey || undefined;

    const result = await runPurchase({
      userId: req.user.id,
      serviceType: "cable",
      amount: plan.amount,
      phone: cardNumber,
      planId: String(serviceID),
      idempotencyKey,
      referencePrefix: `cable-${serviceID}`,
      providerCall: () => purchaseCable(serviceID, cardNumber),
      onSuccess: (purchaseDoc) => {
        processStreakUpdate(req.user.id, Number(plan.amount)).catch((err) => console.error("[streak] processStreakUpdate failed:", err.message));

        processSuccessfulPurchase({
          userId: req.user.id,
          amount: Number(plan.amount),
          purchaseId: purchaseDoc._id,
        }).catch((err) => console.error("[referral] processSuccessfulPurchase failed:", err.message));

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
