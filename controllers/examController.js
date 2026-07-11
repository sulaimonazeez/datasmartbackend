// controllers/examController.js
import crypto from "crypto";
import { runPurchase } from "../services/transactionEngine.js";
import { purchaseExamPins } from "../services/processExam.js";
import { getExamPlanByCode } from "../config/examPlans.js";
import { processSuccessfulPurchase } from "../services/referralService.js";
import { flagSuspiciousTransaction } from "../services/securityService.js";
import { emailReceiptIfSuccessful } from "../services/receiptService.js";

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

    const idempotencyKey = req.headers["idempotency-key"] || req.body.idempotencyKey || undefined;
    const requestId = crypto.randomUUID();

    const result = await runPurchase({
      userId: req.user.id,
      serviceType: "exam", // NOTE: confirm this matches an enum value your models accept — see note below
      amount,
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