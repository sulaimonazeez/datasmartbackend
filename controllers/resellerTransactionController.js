// ═══════════════════════════════════════════════════════════
// PayStar — Reseller Transaction Controller
// All core VTU endpoints for the reseller API.
// Every route requires resellerAuthMiddleware.
// ═══════════════════════════════════════════════════════════

import mongoose from "mongoose";
import ResellerAccount from "../models/ResellerAccount.js";
import ResellerTransaction from "../models/ResellerTransaction.js";
import DataPlan from "../models/DataPlan.js";
import CablePlan from "../models/CablePlan.js";
import { purchaseData } from "../services/processData.js";
import { purchaseAirtime } from "../services/processAirtime.js";
import axios from "axios";

// ── Idempotency guard ────────────────────────────────────────
// If a transaction with this key already exists, return it immediately
// without re-processing. This prevents double-spend on retried requests.
async function checkIdempotency(resellerId, idempotencyKey) {
  if (!idempotencyKey) return null;
  return ResellerTransaction.findOne({
    reseller: resellerId,
    idempotencyKey,
  });
}

// ── Generate internal reference ──────────────────────────────
function makeReference(serviceType) {
  return `RS-${serviceType.toUpperCase()}-${Date.now()}-${Math.random()
    .toString(36)
    .slice(2, 7)
    .toUpperCase()}`;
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
      data: {
        balance: reseller.walletBalance,
        totalProfit: reseller.totalProfit,
        currency: "NGN",
      },
    });
  } catch (err) {
    console.error("[RESELLER BALANCE]", err.message);
    return res.status(500).json({ success: false, message: "Server error" });
  }
};

// ═══════════════════════════════════════════════════════════
// GET /reseller/v1/plans
// Returns all plans with reseller pricing applied
// ═══════════════════════════════════════════════════════════
export const getPlans = async (req, res) => {
  try {
    const reseller = req.reseller;
    const { type, network } = req.query;

    if (!type || !["data", "cable"].includes(type)) {
      return res.status(400).json({
        success: false,
        message: "Query param 'type' is required: data | cable",
      });
    }

    if (type === "data") {
      const query = network ? { network: new RegExp(network, "i") } : {};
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

    if (type === "cable") {
      const plans = await CablePlan.find({}).lean();
      const pricedPlans = plans.map((plan) => ({
        serviceID: plan.serviceID,
        provider: plan.provider,
        planName: plan.planName,
        baseCost: plan.amount,
        resellerPrice: reseller.computePrice("cable", plan.amount),
        currency: "NGN",
      }));

      req.writeAudit?.(200, "success");
      return res.status(200).json({ success: true, count: pricedPlans.length, data: pricedPlans });
    }
  } catch (err) {
    console.error("[RESELLER PLANS]", err.message);
    return res.status(500).json({ success: false, message: "Server error" });
  }
};

// ═══════════════════════════════════════════════════════════
// POST /reseller/v1/data
// Body: { serviceId, phoneNumber, idempotencyKey }
// ═══════════════════════════════════════════════════════════
export const buyData = async (req, res) => {
  const session = await mongoose.startSession();
  session.startTransaction();

  try {
    const { serviceId, phoneNumber, idempotencyKey } = req.body;
    const reseller = req.reseller;

    // Input validation
    if (!serviceId || !phoneNumber || !idempotencyKey) {
      await session.abortTransaction();
      return res.status(400).json({
        success: false,
        message: "serviceId, phoneNumber, and idempotencyKey are required",
      });
    }

    // Idempotency: if request already processed, return cached result
    const existing = await checkIdempotency(reseller._id, idempotencyKey);
    if (existing) {
      await session.abortTransaction();
      return res.status(200).json({
        success: true,
        idempotent: true,
        message: "Duplicate request — returning original result",
        data: existing,
      });
    }

    // Find plan + compute reseller price
    const plan = await DataPlan.findOne({ serviceID: serviceId });
    if (!plan) {
      await session.abortTransaction();
      return res.status(404).json({ success: false, message: "Plan not found" });
    }

    const baseCost = plan.amount;
    const amountCharged = reseller.computePrice("data", baseCost);
    const profit = amountCharged - baseCost;

    // Wallet check
    const freshReseller = await ResellerAccount.findById(reseller._id).session(session);
    if (freshReseller.walletBalance < amountCharged) {
      await session.abortTransaction();
      return res.status(402).json({
        success: false,
        message: "Insufficient wallet balance",
        required: amountCharged,
        available: freshReseller.walletBalance,
      });
    }

    const reference = makeReference("data");

    // Create pending transaction
    const [tx] = await ResellerTransaction.create(
      [
        {
          reseller: reseller._id,
          serviceType: "data",
          recipient: phoneNumber,
          planId: serviceId,
          baseCost,
          amountCharged,
          profit,
          status: "processing",
          idempotencyKey,
          reference,
        },
      ],
      { session }
    );

    // Debit wallet
    freshReseller.walletBalance -= amountCharged;
    await freshReseller.save({ session });

    // Call provider
    let finalStatus = "failed";
    let message = "Provider error";
    let providerRef = reference;
    let providerResponse = {};

    try {
      const result = await purchaseData(serviceId, phoneNumber);
      const rawStatus =
        result?.raw?.status?.toLowerCase() ||
        result?.raw?.Status?.toLowerCase() ||
        "failed";

      providerResponse = result?.raw || {};
      message = result?.raw?.message || result?.raw?.Message || "Completed";
      providerRef = result?.raw?.reference || result?.raw?.data?.reference || reference;

      if (rawStatus === "success") finalStatus = "success";
      else if (rawStatus === "pending") finalStatus = "pending";
      else finalStatus = "failed";
    } catch (providerErr) {
      finalStatus = "failed";
      message = providerErr.message || "Provider error";
    }

    // Refund on failure
    if (finalStatus === "failed") {
      freshReseller.walletBalance += amountCharged;
      await freshReseller.save({ session });
    }

    // Credit profit only on success
    if (finalStatus === "success") {
      await ResellerAccount.updateOne(
        { _id: reseller._id },
        { $inc: { totalProfit: profit } },
        { session }
      );
    }

    // Update transaction record
    await ResellerTransaction.updateOne(
      { _id: tx._id },
      {
        status: finalStatus,
        message,
        providerReference: providerRef,
        providerResponse,
        refundApplied: finalStatus === "failed",
      },
      { session }
    );

    await session.commitTransaction();
    session.endSession();

    req.writeAudit?.(200, finalStatus === "failed" ? "failed" : "success", tx._id);

    const statusCode =
      finalStatus === "success" ? 200 : finalStatus === "pending" ? 202 : 400;

    return res.status(statusCode).json({
      success: finalStatus !== "failed",
      status: finalStatus.toUpperCase(),
      message,
      reference,
      providerReference: providerRef,
    });
  } catch (err) {
    await session.abortTransaction();
    session.endSession();
    console.error("[RESELLER BUY DATA]", err.message);
    return res.status(500).json({ success: false, message: "Server error" });
  }
};

// ═══════════════════════════════════════════════════════════
// POST /reseller/v1/airtime
// Body: { network, phoneNumber, amount, idempotencyKey }
// ═══════════════════════════════════════════════════════════
export const buyAirtime = async (req, res) => {
  const session = await mongoose.startSession();
  session.startTransaction();

  try {
    const { network, phoneNumber, amount, idempotencyKey } = req.body;
    const reseller = req.reseller;

    if (!network || !phoneNumber || !amount || !idempotencyKey) {
      await session.abortTransaction();
      return res.status(400).json({
        success: false,
        message: "network, phoneNumber, amount, and idempotencyKey are required",
      });
    }

    const networks = { mtn: 1, airtel: 2, glo: 3, "9mobile": 4 };
    const serviceId = networks[network.toLowerCase()];
    if (!serviceId) {
      await session.abortTransaction();
      return res.status(400).json({ success: false, message: "Invalid network. Use: mtn | airtel | glo | 9mobile" });
    }

    // Idempotency
    const existing = await checkIdempotency(reseller._id, idempotencyKey);
    if (existing) {
      await session.abortTransaction();
      return res.status(200).json({
        success: true,
        idempotent: true,
        message: "Duplicate request — returning original result",
        data: existing,
      });
    }

    const baseCost = Number(amount);
    if (isNaN(baseCost) || baseCost < 50) {
      await session.abortTransaction();
      return res.status(400).json({ success: false, message: "Minimum airtime amount is ₦50" });
    }

    const amountCharged = reseller.computePrice("airtime", baseCost);
    const profit = amountCharged - baseCost;

    const freshReseller = await ResellerAccount.findById(reseller._id).session(session);
    if (freshReseller.walletBalance < amountCharged) {
      await session.abortTransaction();
      return res.status(402).json({
        success: false,
        message: "Insufficient wallet balance",
        required: amountCharged,
        available: freshReseller.walletBalance,
      });
    }

    const reference = makeReference("airtime");
    const [tx] = await ResellerTransaction.create(
      [
        {
          reseller: reseller._id,
          serviceType: "airtime",
          recipient: phoneNumber,
          planId: `${network}-${baseCost}`,
          baseCost,
          amountCharged,
          profit,
          status: "processing",
          idempotencyKey,
          reference,
        },
      ],
      { session }
    );

    freshReseller.walletBalance -= amountCharged;
    await freshReseller.save({ session });

    let finalStatus = "failed";
    let message = "Provider error";
    let providerRef = reference;
    let providerResponse = {};

    try {
      const result = await purchaseAirtime(serviceId, phoneNumber, baseCost);
      const rawStatus =
        result?.raw?.status?.toLowerCase() ||
        result?.raw?.Status?.toLowerCase() ||
        "failed";

      providerResponse = result?.raw || {};
      message = result?.raw?.message || "Completed";
      providerRef = result?.raw?.data?.reference || reference;

      finalStatus = rawStatus === "success" ? "success" : rawStatus === "pending" ? "pending" : "failed";
    } catch (providerErr) {
      finalStatus = "failed";
      message = providerErr.message;
    }

    if (finalStatus === "failed") {
      freshReseller.walletBalance += amountCharged;
      await freshReseller.save({ session });
    }

    if (finalStatus === "success") {
      await ResellerAccount.updateOne(
        { _id: reseller._id },
        { $inc: { totalProfit: profit } },
        { session }
      );
    }

    await ResellerTransaction.updateOne(
      { _id: tx._id },
      { status: finalStatus, message, providerReference: providerRef, providerResponse, refundApplied: finalStatus === "failed" },
      { session }
    );

    await session.commitTransaction();
    session.endSession();

    req.writeAudit?.(200, finalStatus === "failed" ? "failed" : "success", tx._id);

    const statusCode = finalStatus === "success" ? 200 : finalStatus === "pending" ? 202 : 400;
    return res.status(statusCode).json({
      success: finalStatus !== "failed",
      status: finalStatus.toUpperCase(),
      message,
      reference,
      providerReference: providerRef,
    });
  } catch (err) {
    await session.abortTransaction();
    session.endSession();
    console.error("[RESELLER BUY AIRTIME]", err.message);
    return res.status(500).json({ success: false, message: "Server error" });
  }
};

// ═══════════════════════════════════════════════════════════
// POST /reseller/v1/cable
// Body: { serviceID, cardNumber, idempotencyKey }
// ═══════════════════════════════════════════════════════════
export const buyCable = async (req, res) => {
  const session = await mongoose.startSession();
  session.startTransaction();

  try {
    const { serviceID, cardNumber, idempotencyKey } = req.body;
    const reseller = req.reseller;

    if (!serviceID || !cardNumber || !idempotencyKey) {
      await session.abortTransaction();
      return res.status(400).json({
        success: false,
        message: "serviceID, cardNumber, and idempotencyKey are required",
      });
    }

    if (!/^\d{10,}$/.test(cardNumber)) {
      await session.abortTransaction();
      return res.status(400).json({ success: false, message: "Invalid IUC / card number" });
    }

    const existing = await checkIdempotency(reseller._id, idempotencyKey);
    if (existing) {
      await session.abortTransaction();
      return res.status(200).json({ success: true, idempotent: true, data: existing });
    }

    const plan = await CablePlan.findOne({ serviceID });
    if (!plan) {
      await session.abortTransaction();
      return res.status(404).json({ success: false, message: "Cable plan not found" });
    }

    const baseCost = plan.amount;
    const amountCharged = reseller.computePrice("cable", baseCost);
    const profit = amountCharged - baseCost;

    const freshReseller = await ResellerAccount.findById(reseller._id).session(session);
    if (freshReseller.walletBalance < amountCharged) {
      await session.abortTransaction();
      return res.status(402).json({
        success: false,
        message: "Insufficient wallet balance",
        required: amountCharged,
        available: freshReseller.walletBalance,
      });
    }

    const reference = makeReference("cable");
    const [tx] = await ResellerTransaction.create(
      [
        {
          reseller: reseller._id,
          serviceType: "cable",
          recipient: cardNumber,
          planId: serviceID,
          baseCost,
          amountCharged,
          profit,
          status: "processing",
          idempotencyKey,
          reference,
        },
      ],
      { session }
    );

    freshReseller.walletBalance -= amountCharged;
    await freshReseller.save({ session });

    let finalStatus = "failed";
    let message = "Provider error";
    let providerRef = reference;
    let providerResponse = {};

    try {
      const response = await axios.post(
        "https://inlomax.com/api/subcable",
        { serviceID, iucNum: cardNumber },
        {
          headers: {
            Authorization: `Token ${process.env.INLOMAX_API_KEY}`,
            "Content-Type": "application/json",
          },
        }
      );

      const apiStatus = response.data?.status?.toLowerCase() || "failed";
      providerResponse = response.data || {};
      message = response.data?.message || "Completed";
      providerRef = response.data?.data?.reference || reference;
      finalStatus = apiStatus === "success" ? "success" : "failed";
    } catch (providerErr) {
      finalStatus = "failed";
      message = providerErr.response?.data?.message || providerErr.message;
    }

    if (finalStatus === "failed") {
      freshReseller.walletBalance += amountCharged;
      await freshReseller.save({ session });
    }

    if (finalStatus === "success") {
      await ResellerAccount.updateOne(
        { _id: reseller._id },
        { $inc: { totalProfit: profit } },
        { session }
      );
    }

    await ResellerTransaction.updateOne(
      { _id: tx._id },
      { status: finalStatus, message, providerReference: providerRef, providerResponse, refundApplied: finalStatus === "failed" },
      { session }
    );

    await session.commitTransaction();
    session.endSession();

    req.writeAudit?.(200, finalStatus === "failed" ? "failed" : "success", tx._id);

    return res.status(finalStatus === "success" ? 200 : 400).json({
      success: finalStatus === "success",
      status: finalStatus.toUpperCase(),
      message,
      reference,
      providerReference: providerRef,
    });
  } catch (err) {
    await session.abortTransaction();
    session.endSession();
    console.error("[RESELLER BUY CABLE]", err.message);
    return res.status(500).json({ success: false, message: "Server error" });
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
      ResellerTransaction.find(filter)
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit)
        .lean(),
      ResellerTransaction.countDocuments(filter),
    ]);

    req.writeAudit?.(200, "success");
    return res.status(200).json({
      success: true,
      data: transactions,
      pagination: {
        page,
        limit,
        total,
        pages: Math.ceil(total / limit),
      },
    });
  } catch (err) {
    console.error("[RESELLER TRANSACTIONS]", err.message);
    return res.status(500).json({ success: false, message: "Server error" });
  }
};
