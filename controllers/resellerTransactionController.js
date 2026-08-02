// ═══════════════════════════════════════════════════════════
// PayStar — Reseller Transaction Controller
// All core VTU endpoints for the reseller API.
// Every route requires resellerAuthMiddleware (v1) or resellerJwtMiddleware (dash).
//
// Money-moving logic (debit/provider-call/finalize) now lives in
// services/resellerTransactionEngine.js — see that file for why. This
// controller is just input validation + pricing + wiring the right
// provider service into the engine.
// ═══════════════════════════════════════════════════════════

import ResellerAccount from "../models/ResellerAccount.js";
import ResellerTransaction from "../models/ResellerTransaction.js";
import DataPlan from "../models/DataPlan.js";
import CablePlan from "../models/CablePlan.js";
import { purchaseData } from "../services/processData.js";
import { purchaseAirtime } from "../services/processAirtime.js";
import { purchaseCable } from "../services/processCable.js";
import { runResellerPurchase, InsufficientBalanceError } from "../services/resellerTransactionEngine.js";

function errorResponse(res, err) {
  if (err instanceof InsufficientBalanceError) {
    return res.status(402).json({
      success: false,
      message: err.message,
      error: { code: err.code },
      required: err.required,
      available: err.available,
    });
  }
  console.error("[RESELLER PURCHASE]", err.message, err.stack);
  return res.status(500).json({ success: false, message: "Server error", error: { code: "SERVER_ERROR" } });
}

// ═══════════════════════════════════════════════════════════
// GET /reseller/v1/balance
// ═══════════════════════════════════════════════════════════
export const getBalance = async (req, res) => {
  try {
    const reseller = await ResellerAccount.findById(req.reseller._id).select(
      "businessName walletBalance totalProfit status"
    );
    req.writeAudit?.(200, "success");
    return res.status(200).json({
      success: true,
      data: { balance: reseller.walletBalance, totalProfit: reseller.totalProfit, currency: "NGN" },
    });
  } catch (err) {
    console.error("[RESELLER BALANCE]", err.message);
    return res.status(500).json({ success: false, message: "Server error", error: { code: "SERVER_ERROR" } });
  }
};

// ═══════════════════════════════════════════════════════════
// GET /reseller/v1/plans
// Returns all plans with reseller pricing applied. serviceID is the
// opaque, provider-owned identifier — callers must read it from here,
// never hardcode it (see API docs for why).
// ═══════════════════════════════════════════════════════════
export const getPlans = async (req, res) => {
  try {
    const reseller = req.reseller;
    const { type, network } = req.query;

    if (!type || !["data", "cable"].includes(type)) {
      return res.status(400).json({
        success: false,
        message: "Query param 'type' is required: data | cable",
        error: { code: "BAD_REQUEST" },
      });
    }

    if (type === "data") {
      const query = network ? { network: new RegExp(`^${network}$`, "i") } : {};
      const plans = await DataPlan.find(query).lean();
      const pricedPlans = plans.map((plan) => ({
        serviceID: plan.serviceID,
        network: plan.network,
        dataPlan: plan.dataPlan,
        validity: plan.validity,
        baseCost: plan.amount,
        resellerPrice: reseller.computePrice("data", plan.amount),
        currency: "NGN",
      }));
      req.writeAudit?.(200, "success");
      return res.status(200).json({ success: true, count: pricedPlans.length, data: pricedPlans });
    }

    const plans = await CablePlan.find({}).lean();
    const pricedPlans = plans.map((plan) => ({
      serviceID: plan.serviceID,
      provider: plan.cable,
      planName: plan.cablePlan,
      baseCost: plan.amount,
      resellerPrice: reseller.computePrice("cable", plan.amount),
      currency: "NGN",
    }));
    req.writeAudit?.(200, "success");
    return res.status(200).json({ success: true, count: pricedPlans.length, data: pricedPlans });
  } catch (err) {
    console.error("[RESELLER PLANS]", err.message);
    return res.status(500).json({ success: false, message: "Server error", error: { code: "SERVER_ERROR" } });
  }
};

// ═══════════════════════════════════════════════════════════
// POST /reseller/v1/data
// Body: { serviceId, phoneNumber, idempotencyKey }
// serviceId MUST come from a prior GET /v1/plans?type=data call.
// ═══════════════════════════════════════════════════════════
export const buyData = async (req, res) => {
  try {
    const { serviceId, phoneNumber, idempotencyKey } = req.body;
    const reseller = req.reseller;

    if (!serviceId || !phoneNumber || !idempotencyKey) {
      return res.status(400).json({
        success: false,
        message: "serviceId, phoneNumber, and idempotencyKey are required",
        error: { code: "BAD_REQUEST" },
      });
    }

    const plan = await DataPlan.findOne({ serviceID: serviceId }).lean();
    if (!plan) {
      return res.status(404).json({
        success: false,
        message: "Plan not found. serviceId values change as plans sync — refetch GET /v1/plans and retry.",
        error: { code: "NOT_FOUND" },
      });
    }

    const baseCost = plan.amount;
    const amountCharged = reseller.computePrice("data", baseCost);

    const result = await runResellerPurchase({
      resellerId: reseller._id,
      serviceType: "data",
      baseCost,
      amountCharged,
      recipient: phoneNumber,
      planId: serviceId,
      idempotencyKey,
      providerCall: (doc) => purchaseData(serviceId, phoneNumber, doc.reference),
    });

    req.writeAudit?.(result.httpStatus, result.body.success ? "success" : "failed");
    return res.status(result.httpStatus).json(result.body);
  } catch (err) {
    return errorResponse(res, err);
  }
};

// ═══════════════════════════════════════════════════════════
// POST /reseller/v1/airtime
// Body: { network, phoneNumber, amount, idempotencyKey }
// ═══════════════════════════════════════════════════════════
const NETWORK_SERVICE_IDS = { mtn: 1, airtel: 2, glo: 3, "9mobile": 4 };

export const buyAirtime = async (req, res) => {
  try {
    const { network, phoneNumber, amount, idempotencyKey } = req.body;
    const reseller = req.reseller;

    if (!network || !phoneNumber || !amount || !idempotencyKey) {
      return res.status(400).json({
        success: false,
        message: "network, phoneNumber, amount, and idempotencyKey are required",
        error: { code: "BAD_REQUEST" },
      });
    }

    const serviceId = NETWORK_SERVICE_IDS[network.toLowerCase()];
    if (!serviceId) {
      return res.status(400).json({
        success: false,
        message: "Invalid network. Use: mtn | airtel | glo | 9mobile",
        error: { code: "BAD_REQUEST" },
      });
    }

    const baseCost = Number(amount);
    if (isNaN(baseCost) || baseCost < 50) {
      return res.status(400).json({
        success: false,
        message: "Minimum airtime amount is \u20a650",
        error: { code: "BAD_REQUEST" },
      });
    }

    const amountCharged = reseller.computePrice("airtime", baseCost);

    const result = await runResellerPurchase({
      resellerId: reseller._id,
      serviceType: "airtime",
      baseCost,
      amountCharged,
      recipient: phoneNumber,
      planId: `${network}-${baseCost}`,
      idempotencyKey,
      providerCall: (doc) => purchaseAirtime(serviceId, phoneNumber, baseCost, doc.reference),
    });

    req.writeAudit?.(result.httpStatus, result.body.success ? "success" : "failed");
    return res.status(result.httpStatus).json(result.body);
  } catch (err) {
    return errorResponse(res, err);
  }
};

// ═══════════════════════════════════════════════════════════
// POST /reseller/v1/cable
// Body: { serviceID, cardNumber, idempotencyKey }
// serviceID MUST come from a prior GET /v1/plans?type=cable call.
// ═══════════════════════════════════════════════════════════
export const buyCable = async (req, res) => {
  try {
    const { serviceID, cardNumber, idempotencyKey } = req.body;
    const reseller = req.reseller;

    if (!serviceID || !cardNumber || !idempotencyKey) {
      return res.status(400).json({
        success: false,
        message: "serviceID, cardNumber, and idempotencyKey are required",
        error: { code: "BAD_REQUEST" },
      });
    }

    if (!/^\d{10,}$/.test(cardNumber)) {
      return res.status(400).json({
        success: false,
        message: "Invalid IUC / card number",
        error: { code: "BAD_REQUEST" },
      });
    }

    const plan = await CablePlan.findOne({ serviceID }).lean();
    if (!plan) {
      return res.status(404).json({
        success: false,
        message: "Cable plan not found. serviceID values change as plans sync — refetch GET /v1/plans?type=cable and retry.",
        error: { code: "NOT_FOUND" },
      });
    }

    const baseCost = plan.amount;
    const amountCharged = reseller.computePrice("cable", baseCost);

    const result = await runResellerPurchase({
      resellerId: reseller._id,
      serviceType: "cable",
      baseCost,
      amountCharged,
      recipient: cardNumber,
      planId: serviceID,
      idempotencyKey,
      providerCall: (doc) => purchaseCable(serviceID, cardNumber, doc.reference),
    });

    req.writeAudit?.(result.httpStatus, result.body.success ? "success" : "failed");
    return res.status(result.httpStatus).json(result.body);
  } catch (err) {
    return errorResponse(res, err);
  }
};

// ═══════════════════════════════════════════════════════════
// GET /reseller/v1/transactions
// Query: ?page=1&limit=20&status=success&serviceType=data
// ═══════════════════════════════════════════════════════════
export const getTransactions = async (req, res) => {
  try {
    const reseller = req.reseller;
    const page = Math.max(1, parseInt(req.query.page) || 1);
    const limit = Math.min(100, Math.max(1, parseInt(req.query.limit) || 20));
    const skip = (page - 1) * limit;

    const filter = { reseller: reseller._id };
    if (req.query.status) filter.status = req.query.status;
    if (req.query.serviceType) filter.serviceType = req.query.serviceType;

    const [transactions, total] = await Promise.all([
      ResellerTransaction.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
      ResellerTransaction.countDocuments(filter),
    ]);

    req.writeAudit?.(200, "success");
    return res.status(200).json({
      success: true,
      data: transactions,
      pagination: { page, limit, total, pages: Math.ceil(total / limit) },
    });
  } catch (err) {
    console.error("[RESELLER TRANSACTIONS]", err.message);
    return res.status(500).json({ success: false, message: "Server error", error: { code: "SERVER_ERROR" } });
  }
};
