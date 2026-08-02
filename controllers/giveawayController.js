// controllers/giveawayController.js
//
// Complete giveaway system with three reward types:
//   WALLET_CREDIT – credits the user's wallet directly (no VTU call)
//   AIRTIME        – delivers airtime to a phone number the user provides
//   DATA           – delivers a data bundle the user selects
//
// Integration strategy:
//   For AIRTIME and DATA we re-use the existing provider service functions
//   (purchaseAirtime / purchaseData) and write a PurchaseSchema record so the
//   transaction appears in the user's history just like a paid purchase —
//   except we skip the wallet debit step entirely (the giveaway is free).
//
// This keeps the business logic DRY: same delivery path, same history record,
// same provider error handling — only the payment step is absent.

import mongoose from "mongoose";
import crypto   from "crypto";
import GiveawayCampaign from "../models/GiveawayCampaign.js";
import GiveawayClaim    from "../models/GiveawayClaim.js";
import Balance          from "../models/Balance.js";
import User             from "../models/UserDb.js";
import DataPlan         from "../models/DataPlan.js";
import PurchaseSchema   from "../models/PurchaseSchema.js";
import { purchaseAirtime } from "../services/processAirtime.js";
import { purchaseData }    from "../services/processData.js";

// ── Shared helpers ──────────────────────────────────────────────────────────

const NETWORK_AIRTIME_IDS = { mtn: 1, airtel: 2, glo: 3, "9mobile": 4, mobile9: 4 };

function generateReference(prefix) {
  return `${prefix}-${Date.now()}-${crypto.randomBytes(3).toString("hex")}`;
}

function isCampaignOpen(campaign) {
  const now = Date.now();
  return (
    campaign.status === "active" &&
    now >= new Date(campaign.start_time).getTime() &&
    now <= new Date(campaign.end_time).getTime() &&
    campaign.claimed_count < campaign.total_winners
  );
}

async function autoDeactivateIfExhausted(campaignId) {
  const c = await GiveawayCampaign.findById(campaignId);
  if (!c || c.status === "inactive") return;
  const exhausted =
    c.claimed_count >= c.total_winners || Date.now() > new Date(c.end_time).getTime();
  if (exhausted) {
    await GiveawayCampaign.findByIdAndUpdate(campaignId, { status: "inactive" });
  }
}

// ── Fulfillment helpers (called after slot is reserved) ─────────────────────

/**
 * Deliver airtime for a giveaway claim.
 * Creates a PurchaseSchema record with amountDebited=0 (free).
 * Returns { purchase_id, fulfillment_status }.
 */
async function fulfillAirtime({ userId, phone, network, amount, campaignId }) {
  const serviceId = NETWORK_AIRTIME_IDS[network?.toLowerCase()];
  if (!serviceId) throw new Error(`Unknown airtime network: ${network}`);

  const reference = generateReference(`giveaway-airtime-${serviceId}`);

  // Create a pending purchase record (user pays nothing)
  const [purchaseDoc] = await PurchaseSchema.create([
    {
      user:        userId,
      serviceType: "airtime",
      amount,
      amountDebited: 0,          // giveaway — no debit
      status:      "processing",
      message:     "Giveaway airtime — processing",
      reference,
      phone,
      planId:      String(serviceId),
    },
  ]);

  // Call provider
  let finalStatus = "failed";
  let message = "Airtime delivery failed";
  let responseData = {};
  let providerReference = reference;

  try {
    const giveawayRef = `giveaway-${Date.now()}-${Math.random().toString(36).slice(2,8)}`;
    const result = await purchaseAirtime(serviceId, phone, amount, giveawayRef);
    finalStatus = result.status === "success" ? "delivered" : result.status === "pending" ? "pending" : "failed";
    message = result.message || message;
    providerReference = result.providerReference || reference;
    responseData = result.raw || {};
  } catch (err) {
    console.error("[GIVEAWAY] airtime provider error:", err.message);
    message = err.message || message;
    responseData = { error: err.message };
  }

  // Finalize purchase record
  await PurchaseSchema.findByIdAndUpdate(purchaseDoc._id, {
    status:       finalStatus === "delivered" ? "success" : finalStatus,
    message,
    reference:    providerReference,
    responseData,
  });

  return { purchase_id: purchaseDoc._id, fulfillment_status: finalStatus };
}

/**
 * Deliver a data bundle for a giveaway claim.
 * Resolves the plan server-side (never trusts client amount).
 */
async function fulfillData({ userId, phone, serviceId, campaignId }) {
  const plan = await DataPlan.findOne({ serviceID: serviceId });
  if (!plan) throw new Error(`Data plan not found: ${serviceId}`);

  const reference = generateReference(`giveaway-data-${serviceId}`);

  const [purchaseDoc] = await PurchaseSchema.create([
    {
      user:        userId,
      serviceType: "data",
      amount:      plan.amount,
      amountDebited: 0,           // giveaway — no debit
      status:      "processing",
      message:     "Giveaway data — processing",
      reference,
      phone,
      planId:      String(serviceId),
    },
  ]);

  let finalStatus = "failed";
  let message = "Data delivery failed";
  let responseData = {};
  let providerReference = reference;

  try {
    const giveawayRef = `giveaway-${Date.now()}-${Math.random().toString(36).slice(2,8)}`;
    const result = await purchaseData(serviceId, phone, giveawayRef);
    finalStatus = result.status === "success" ? "delivered" : result.status === "pending" ? "pending" : "failed";
    message = result.message || message;
    providerReference = result.providerReference || reference;
    responseData = result.raw || {};
  } catch (err) {
    console.error("[GIVEAWAY] data provider error:", err.message);
    message = err.message || message;
    responseData = { error: err.message };
  }

  await PurchaseSchema.findByIdAndUpdate(purchaseDoc._id, {
    status:    finalStatus === "delivered" ? "success" : finalStatus,
    message,
    reference: providerReference,
    responseData,
  });

  return { purchase_id: purchaseDoc._id, fulfillment_status: finalStatus };
}

// ── Public endpoints ────────────────────────────────────────────────────────

/**
 * GET /api/giveaway/active
 * Returns the currently active campaign (or null).
 * No auth required.
 */
export const getActiveCampaign = async (req, res) => {
  try {
    const now = new Date();
    const campaign = await GiveawayCampaign.findOne({
      status:     "active",
      start_time: { $lte: now },
      end_time:   { $gte: now },
    })
      .select("-created_by")
      .lean();

    if (!campaign) return res.status(200).json({ campaign: null });

    const slots_remaining = Math.max(campaign.total_winners - campaign.claimed_count, 0);
    return res.status(200).json({ campaign: { ...campaign, slots_remaining } });
  } catch (err) {
    console.error("[GIVEAWAY] getActiveCampaign error:", err.message);
    return res.status(500).json({ message: "Server error" });
  }
};

/**
 * POST /api/giveaway/claim
 * Authenticated users only.
 *
 * Body (common):
 *   { device_id: string }
 *
 * Body (AIRTIME):
 *   { device_id, phone_number, network }
 *
 * Body (DATA):
 *   { device_id, phone_number, network }
 *   — service_id is resolved from the campaign's data_plan.service_id,
 *     never from the client.
 *
 * Body (WALLET_CREDIT):
 *   { device_id }
 *   — no phone or network needed.
 *
 * Security layers (in order):
 *  1. JWT auth (verifyToken middleware)
 *  2. Campaign open check (status, time, slots)
 *  3. Input validation per reward type
 *  4. Duplicate checks (user / phone / device)
 *  5. Atomic slot reservation via findOneAndUpdate with $inc
 *  6. Fulfillment (wallet credit / airtime delivery / data delivery)
 *  7. MongoDB unique index as ultimate backstop
 */
export const claimGiveaway = async (req, res) => {
  const userId  = req.user?.id;
  const deviceId = req.body?.device_id?.toString().trim();
  const ipAddr  = req.headers["x-forwarded-for"]?.split(",")[0]?.trim()
               || req.socket?.remoteAddress
               || null;

  if (!deviceId || deviceId.length < 8 || deviceId.length > 256) {
    return res.status(400).json({ message: "A valid device ID is required to claim this reward." });
  }

  // ── Find active campaign ─────────────────────────────────────────────────
  const now = new Date();
  const campaign = await GiveawayCampaign.findOne({
    status:     "active",
    start_time: { $lte: now },
    end_time:   { $gte: now },
  });

  if (!campaign) {
    return res.status(404).json({ message: "There is no active giveaway campaign right now." });
  }
  if (!isCampaignOpen(campaign)) {
    return res.status(400).json({ message: "All slots for this campaign have been claimed." });
  }

  const rewardType = campaign.reward_type;

  // ── Validate reward-type-specific input ─────────────────────────────────
  let phoneNumber = null;
  let network     = null;

  if (rewardType === "AIRTIME") {
    phoneNumber = req.body?.phone_number?.toString().trim();
    network     = req.body?.network?.toString().toLowerCase().trim();
    if (!phoneNumber || phoneNumber.length < 10) {
      return res.status(400).json({ message: "Please enter a valid phone number." });
    }
    if (!network || !NETWORK_AIRTIME_IDS[network]) {
      return res.status(400).json({ message: "Please select a valid network (MTN, Airtel, Glo, 9mobile)." });
    }
  }

  if (rewardType === "DATA") {
    phoneNumber = req.body?.phone_number?.toString().trim();
    network     = req.body?.network?.toString().toLowerCase().trim();
    if (!phoneNumber || phoneNumber.length < 10) {
      return res.status(400).json({ message: "Please enter a valid phone number." });
    }
    if (!network) {
      return res.status(400).json({ message: "Please select a network." });
    }
    if (!campaign.data_plan?.service_id) {
      return res.status(500).json({ message: "Campaign data plan is not configured. Please contact support." });
    }
  }

  // ── Fetch user ───────────────────────────────────────────────────────────
  const user = await User.findById(userId).select("phoneNumber firstName").lean();
  if (!user) return res.status(401).json({ message: "User not found." });

  // ── Pre-claim duplicate checks ───────────────────────────────────────────
  const orConditions = [
    { user: userId },
    { device_id: deviceId },
  ];
  if (phoneNumber) orConditions.push({ phone_number: phoneNumber });

  const existingClaim = await GiveawayClaim.findOne({
    campaign: campaign._id,
    $or: orConditions,
  }).lean();

  if (existingClaim) {
    if (existingClaim.user.toString() === userId.toString()) {
      return res.status(409).json({ message: "You have already claimed this giveaway." });
    }
    if (phoneNumber && existingClaim.phone_number === phoneNumber) {
      return res.status(409).json({
        message: "This phone number has already been used to claim this giveaway.",
      });
    }
    return res.status(409).json({
      message: "This device has already been used to claim this giveaway.",
    });
  }

  // ── Atomic slot reservation ──────────────────────────────────────────────
  const updatedCampaign = await GiveawayCampaign.findOneAndUpdate(
    {
      _id:           campaign._id,
      status:        "active",
      claimed_count: { $lt: campaign.total_winners },
    },
    { $inc: { claimed_count: 1 } },
    { new: true }
  );

  if (!updatedCampaign) {
    return res.status(400).json({
      message: "Sorry, all reward slots were just claimed. Better luck next time!",
    });
  }

  // ── Fulfillment ─────────────────────────────────────────────────────────
  // Slot is reserved. Now deliver the reward.
  // If delivery fails for VTU types, we still record the claim but mark it
  // as failed. We do NOT re-increment the slot (the slot was consumed).
  // Admin can see failed claims in analytics and re-deliver manually.

  let fulfillment_status = "delivered";
  let purchase_id        = null;
  let responseMessage;
  const claimAmount = campaign.reward_amount;

  try {
    if (rewardType === "WALLET_CREDIT") {
      // ── Wallet credit (simple, always succeeds) ────────────────────────
      await Balance.findOneAndUpdate(
        { user: userId },
        { $inc: { balance: claimAmount } },
        { upsert: true, new: true }
      );
      responseMessage = `🎉 Congratulations! ₦${claimAmount.toLocaleString()} has been credited to your wallet.`;
      fulfillment_status = "delivered";

    } else if (rewardType === "AIRTIME") {
      // ── Airtime delivery ───────────────────────────────────────────────
      const result = await fulfillAirtime({
        userId,
        phone:      phoneNumber,
        network,
        amount:     claimAmount,
        campaignId: campaign._id,
      });
      fulfillment_status = result.fulfillment_status;
      purchase_id        = result.purchase_id;

      if (fulfillment_status === "delivered") {
        responseMessage = `🎉 ₦${claimAmount.toLocaleString()} airtime delivered to ${phoneNumber} successfully!`;
      } else if (fulfillment_status === "pending") {
        responseMessage = `Your airtime is being processed and will be delivered to ${phoneNumber} shortly.`;
      } else {
        responseMessage = `Your slot was reserved, but airtime delivery encountered an issue. Our team will resolve this.`;
      }

    } else if (rewardType === "DATA") {
      // ── Data delivery ──────────────────────────────────────────────────
      const result = await fulfillData({
        userId,
        phone:     phoneNumber,
        serviceId: campaign.data_plan.service_id,
        campaignId: campaign._id,
      });
      fulfillment_status = result.fulfillment_status;
      purchase_id        = result.purchase_id;

      const planLabel = campaign.data_plan.label || "Data bundle";

      if (fulfillment_status === "delivered") {
        responseMessage = `🎉 ${planLabel} delivered to ${phoneNumber} successfully!`;
      } else if (fulfillment_status === "pending") {
        responseMessage = `Your data bundle is being processed and will be delivered to ${phoneNumber} shortly.`;
      } else {
        responseMessage = `Your slot was reserved, but data delivery encountered an issue. Our team will resolve this.`;
      }
    }

    // ── Record the claim ──────────────────────────────────────────────────
    await GiveawayClaim.create([
      {
        user:               userId,
        campaign:           campaign._id,
        reward_type:        rewardType,
        phone_number:       phoneNumber,
        network:            network || null,
        device_id:          deviceId,
        ip_address:         ipAddr,
        amount_credited:    claimAmount,
        purchase_id,
        fulfillment_status,
      },
    ]);

    // Opportunistically auto-deactivate (fire-and-forget)
    autoDeactivateIfExhausted(campaign._id).catch((e) =>
      console.error("[GIVEAWAY] autoDeactivate error:", e.message)
    );

    console.log(
      `[GIVEAWAY] Claimed: user=${userId} campaign=${campaign._id} type=${rewardType} amount=₦${claimAmount} fulfillment=${fulfillment_status}`
    );

    return res.status(200).json({
      message:            responseMessage,
      amount_credited:    claimAmount,
      reward_type:        rewardType,
      fulfillment_status,
      slots_remaining:    Math.max(updatedCampaign.total_winners - updatedCampaign.claimed_count, 0),
    });

  } catch (err) {
    // MongoDB duplicate key — index caught a race we missed at the app layer
    if (err.code === 11000) {
      return res.status(409).json({ message: "You have already claimed this giveaway." });
    }
    console.error("[GIVEAWAY] claimGiveaway error:", err.message);
    return res.status(500).json({ message: "Something went wrong. Please try again." });
  }
};

/**
 * GET /api/giveaway/history
 * Returns the authenticated user's past giveaway claims.
 */
export const getClaimHistory = async (req, res) => {
  try {
    const claims = await GiveawayClaim.find({ user: req.user?.id })
      .sort({ createdAt: -1 })
      .limit(50)
      .populate("campaign", "title reward_amount reward_type status")
      .lean();

    return res.status(200).json({ claims });
  } catch (err) {
    console.error("[GIVEAWAY] getClaimHistory error:", err.message);
    return res.status(500).json({ message: "Server error" });
  }
};

// ── Admin endpoints ─────────────────────────────────────────────────────────

/**
 * POST /api/giveaway/admin/campaign
 * Create a new giveaway campaign. Admin only.
 */
export const createCampaign = async (req, res) => {
  try {
    const {
      title,
      description,
      reward_type,
      reward_amount,
      total_winners,
      start_time,
      end_time,
      status,
      data_plan,
    } = req.body;

    if (!title || !description || !reward_type || !reward_amount || !total_winners || !start_time || !end_time) {
      return res.status(400).json({ message: "All fields are required." });
    }
    if (!["WALLET_CREDIT", "AIRTIME", "DATA"].includes(reward_type)) {
      return res.status(400).json({ message: "Invalid reward type." });
    }
    if (new Date(end_time) <= new Date(start_time)) {
      return res.status(400).json({ message: "end_time must be after start_time." });
    }
    if (Number(reward_amount) < 1 || Number(total_winners) < 1) {
      return res.status(400).json({ message: "reward_amount and total_winners must be at least 1." });
    }
    if (reward_type === "DATA") {
      if (!data_plan?.service_id || !data_plan?.network || !data_plan?.label) {
        return res.status(400).json({ message: "data_plan.service_id, data_plan.network, and data_plan.label are required for DATA reward type." });
      }
    }

    // Only one active campaign at a time
    if (status === "active") {
      const existing = await GiveawayCampaign.findOne({ status: "active" });
      if (existing) {
        return res.status(409).json({
          message: "Another campaign is already active. Deactivate it first.",
        });
      }
    }

    const campaign = await GiveawayCampaign.create({
      title,
      description,
      reward_type,
      reward_amount:  Number(reward_amount),
      total_winners:  Number(total_winners),
      start_time:     new Date(start_time),
      end_time:       new Date(end_time),
      status:         status === "active" ? "active" : "inactive",
      created_by:     req.user.id,
      data_plan:      reward_type === "DATA" ? data_plan : undefined,
    });

    return res.status(201).json({ message: "Campaign created.", campaign });
  } catch (err) {
    console.error("[GIVEAWAY] createCampaign error:", err.message);
    return res.status(500).json({ message: "Server error" });
  }
};

/**
 * PATCH /api/admin/giveaway/campaign/:id
 * Edit a campaign (only inactive campaigns should be edited).
 */
export const editCampaign = async (req, res) => {
  try {
    const campaign = await GiveawayCampaign.findById(req.params.id);
    if (!campaign) return res.status(404).json({ message: "Campaign not found." });

    // Warn but allow editing active campaigns (admin responsibility)
    const {
      title, description, reward_type, reward_amount,
      total_winners, start_time, end_time, data_plan,
    } = req.body;

    if (reward_type && !["WALLET_CREDIT", "AIRTIME", "DATA"].includes(reward_type)) {
      return res.status(400).json({ message: "Invalid reward type." });
    }
    if (start_time && end_time && new Date(end_time) <= new Date(start_time)) {
      return res.status(400).json({ message: "end_time must be after start_time." });
    }

    const update = {};
    if (title)         update.title         = title;
    if (description)   update.description   = description;
    if (reward_type)   update.reward_type   = reward_type;
    if (reward_amount) update.reward_amount = Number(reward_amount);
    if (total_winners) update.total_winners = Number(total_winners);
    if (start_time)    update.start_time    = new Date(start_time);
    if (end_time)      update.end_time      = new Date(end_time);
    if (data_plan)     update.data_plan     = data_plan;

    const updated = await GiveawayCampaign.findByIdAndUpdate(req.params.id, update, { new: true });
    return res.status(200).json({ message: "Campaign updated.", campaign: updated });
  } catch (err) {
    console.error("[GIVEAWAY] editCampaign error:", err.message);
    return res.status(500).json({ message: "Server error" });
  }
};

/**
 * PATCH /api/admin/giveaway/campaign/:id/activate
 */
export const activateCampaign = async (req, res) => {
  try {
    const existing = await GiveawayCampaign.findOne({ status: "active" });
    if (existing && existing._id.toString() !== req.params.id) {
      return res.status(409).json({ message: "Another campaign is already active. Deactivate it first." });
    }
    const campaign = await GiveawayCampaign.findByIdAndUpdate(
      req.params.id,
      { status: "active" },
      { new: true }
    );
    if (!campaign) return res.status(404).json({ message: "Campaign not found." });
    return res.status(200).json({ message: "Campaign activated.", campaign });
  } catch (err) {
    console.error("[GIVEAWAY] activateCampaign error:", err.message);
    return res.status(500).json({ message: "Server error" });
  }
};

/**
 * PATCH /api/admin/giveaway/campaign/:id/deactivate
 */
export const deactivateCampaign = async (req, res) => {
  try {
    const campaign = await GiveawayCampaign.findByIdAndUpdate(
      req.params.id,
      { status: "inactive" },
      { new: true }
    );
    if (!campaign) return res.status(404).json({ message: "Campaign not found." });
    return res.status(200).json({ message: "Campaign deactivated.", campaign });
  } catch (err) {
    console.error("[GIVEAWAY] deactivateCampaign error:", err.message);
    return res.status(500).json({ message: "Server error" });
  }
};

/**
 * GET /api/admin/giveaway/campaigns
 * All campaigns with pagination.
 */
export const listCampaigns = async (req, res) => {
  try {
    const page  = Math.max(parseInt(req.query.page)  || 1, 1);
    const limit = Math.min(parseInt(req.query.limit) || 20, 100);
    const skip  = (page - 1) * limit;

    const [campaigns, total] = await Promise.all([
      GiveawayCampaign.find().sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
      GiveawayCampaign.countDocuments(),
    ]);

    return res.status(200).json({ campaigns, total, page, limit });
  } catch (err) {
    console.error("[GIVEAWAY] listCampaigns error:", err.message);
    return res.status(500).json({ message: "Server error" });
  }
};

/**
 * GET /api/admin/giveaway/campaign/:id/analytics
 * Detailed analytics for a specific campaign.
 */
export const getCampaignAnalytics = async (req, res) => {
  try {
    const campaign = await GiveawayCampaign.findById(req.params.id).lean();
    if (!campaign) return res.status(404).json({ message: "Campaign not found." });

    const [totalClaims, claimsByStatus, recentClaims, deviceCounts, ipCounts] = await Promise.all([
      GiveawayClaim.countDocuments({ campaign: campaign._id }),
      GiveawayClaim.aggregate([
        { $match: { campaign: campaign._id } },
        { $group: { _id: "$fulfillment_status", count: { $sum: 1 } } },
      ]),
      GiveawayClaim.find({ campaign: campaign._id })
        .sort({ createdAt: -1 })
        .limit(50)
        .populate("user", "firstName lastName email phoneNumber")
        .lean(),
      // Fraud signal: multiple claims from the same IP
      GiveawayClaim.aggregate([
        { $match: { campaign: campaign._id, ip_address: { $ne: null } } },
        { $group: { _id: "$ip_address", count: { $sum: 1 } } },
        { $match: { count: { $gt: 1 } } },
        { $sort: { count: -1 } },
        { $limit: 20 },
      ]),
      // Claim velocity: claims per hour (last 24h)
    ]);

    const total_disbursed = totalClaims * campaign.reward_amount;
    const slots_remaining = Math.max(campaign.total_winners - campaign.claimed_count, 0);
    const completion_pct  = campaign.total_winners > 0
      ? Math.round((campaign.claimed_count / campaign.total_winners) * 100)
      : 0;

    // Reshape fulfillment status counts
    const fulfillmentBreakdown = { delivered: 0, pending: 0, failed: 0 };
    claimsByStatus.forEach(({ _id, count }) => {
      if (_id in fulfillmentBreakdown) fulfillmentBreakdown[_id] = count;
    });

    return res.status(200).json({
      campaign,
      stats: {
        totalClaims,
        total_disbursed,
        slots_remaining,
        completion_pct,
        fulfillmentBreakdown,
      },
      fraud: {
        suspicious_ips: ipCounts,
      },
      recentClaims,
    });
  } catch (err) {
    console.error("[GIVEAWAY] getCampaignAnalytics error:", err.message);
    return res.status(500).json({ message: "Server error" });
  }
};
