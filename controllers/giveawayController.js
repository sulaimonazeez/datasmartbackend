import mongoose from "mongoose";
import GiveawayCampaign from "../models/GiveawayCampaign.js";
import GiveawayClaim    from "../models/GiveawayClaim.js";
import Balance          from "../models/Balance.js";
import User             from "../models/UserDb.js";

// ── Helpers ────────────────────────────────────────────────────────────────

/**
 * Returns true if the campaign is logically open for claims right now.
 * Checks: status === "active" AND now is within [start_time, end_time]
 * AND claimed_count < total_winners.
 */
function isCampaignOpen(campaign) {
  const now = Date.now();
  return (
    campaign.status === "active" &&
    now >= new Date(campaign.start_time).getTime() &&
    now <= new Date(campaign.end_time).getTime() &&
    campaign.claimed_count < campaign.total_winners
  );
}

/**
 * Safely deactivate a campaign if it has hit its limits or passed end_time.
 * Called opportunistically after every successful claim — no cron needed.
 * Uses findOneAndUpdate so it is safe under concurrent load.
 */
async function autoDeactivateIfExhausted(campaignId) {
  const c = await GiveawayCampaign.findById(campaignId);
  if (!c || c.status === "inactive") return;
  const exhausted =
    c.claimed_count >= c.total_winners || Date.now() > new Date(c.end_time).getTime();
  if (exhausted) {
    await GiveawayCampaign.findByIdAndUpdate(campaignId, { status: "inactive" });
  }
}

// ── Public endpoints ────────────────────────────────────────────────────────

/**
 * GET /api/giveaway/active
 * Returns the currently active campaign (or null).
 * No auth required — lets the UI tease the giveaway to logged-out visitors.
 */
export const getActiveCampaign = async (req, res) => {
  try {
    const now = new Date();
    const campaign = await GiveawayCampaign.findOne({
      status:     "active",
      start_time: { $lte: now },
      end_time:   { $gte: now },
    })
      .select("-created_by") // don't leak admin user id to public
      .lean();

    if (!campaign) {
      return res.status(200).json({ campaign: null });
    }

    // Compute slots remaining here so the frontend never has to derive it
    const slots_remaining = Math.max(campaign.total_winners - campaign.claimed_count, 0);

    return res.status(200).json({ campaign: { ...campaign, slots_remaining } });
  } catch (err) {
    console.error("[GIVEAWAY] getActiveCampaign error:", err.message);
    return res.status(500).json({ message: "Server error" });
  }
};

/**
 * POST /api/giveaway/claim
 * The core claim flow. Authenticated users only.
 *
 * Body: { device_id: string }
 *
 * Security layers (in order):
 *  1. JWT auth (verifyToken middleware — applied in route)
 *  2. User existence + phone number check
 *  3. Campaign open check (status, time, slots)
 *  4. Duplicate user check (GiveawayClaim index)
 *  5. Duplicate phone check (GiveawayClaim index)
 *  6. Duplicate device check (GiveawayClaim index)
 *  7. Atomic slot reservation via findOneAndUpdate with $inc
 *  8. MongoDB unique index as ultimate backstop against race conditions
 */
export const claimGiveaway = async (req, res) => {
  const userId   = req.user?.id;
  const deviceId = req.body?.device_id?.toString().trim();
  const ipAddr   = req.headers["x-forwarded-for"]?.split(",")[0]?.trim()
                || req.socket?.remoteAddress
                || null;

  // ── Validate device_id ───────────────────────────────────────────────────
  if (!deviceId || deviceId.length < 8 || deviceId.length > 256) {
    return res.status(400).json({
      message: "A valid device ID is required to claim this reward.",
    });
  }

  // ── Fetch user + phone number ────────────────────────────────────────────
  const user = await User.findById(userId).select("phoneNumber firstName").lean();
  if (!user) {
    return res.status(401).json({ message: "User not found." });
  }
  if (!user.phoneNumber) {
    return res.status(400).json({
      message: "You must have a phone number on your account to claim this reward.",
    });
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
  if (campaign.claimed_count >= campaign.total_winners) {
    // Edge case: status not yet flipped — auto-fix and reject
    await GiveawayCampaign.findByIdAndUpdate(campaign._id, { status: "inactive" });
    return res.status(400).json({ message: "All slots for this campaign have been claimed." });
  }

  // ── Pre-claim duplicate checks (fast path — avoid touching the session) ──
  const existingClaim = await GiveawayClaim.findOne({
    campaign: campaign._id,
    $or: [
      { user: userId },
      { phone_number: user.phoneNumber },
      { device_id: deviceId },
    ],
  }).lean();

  if (existingClaim) {
    if (existingClaim.user.toString() === userId.toString()) {
      return res.status(409).json({ message: "You have already claimed this giveaway." });
    }
    if (existingClaim.phone_number === user.phoneNumber) {
      return res.status(409).json({
        message: "This phone number has already been used to claim this giveaway.",
      });
    }
    // device_id match — don't be too specific in the error to avoid fingerprinting
    return res.status(409).json({
      message: "This device has already been used to claim this giveaway.",
    });
  }

  // ── Atomic slot reservation (race-condition safe) ────────────────────────
  // We use findOneAndUpdate with a conditional filter so that if another
  // request sneaks in at the same millisecond and claims the last slot,
  // our update will match 0 documents and we gracefully reject.
  const session = await mongoose.startSession();
  try {
    session.startTransaction();

    // Atomically increment claimed_count ONLY if slots remain
    const updatedCampaign = await GiveawayCampaign.findOneAndUpdate(
      {
        _id:           campaign._id,
        status:        "active",
        claimed_count: { $lt: campaign.total_winners }, // slot must still exist
      },
      { $inc: { claimed_count: 1 } },
      { new: true, session }
    );

    if (!updatedCampaign) {
      // Another request grabbed the last slot between our read and this write
      await session.abortTransaction();
      return res.status(400).json({
        message: "Sorry, all reward slots were just claimed. Better luck next time!",
      });
    }

    // Credit wallet
    await Balance.findOneAndUpdate(
      { user: userId },
      { $inc: { balance: campaign.reward_amount } },
      { upsert: true, new: true, session }
    );

    // Record the claim
    await GiveawayClaim.create(
      [
        {
          user:            userId,
          campaign:        campaign._id,
          phone_number:    user.phoneNumber,
          device_id:       deviceId,
          ip_address:      ipAddr,   // stored for audit only — never used for blocking
          amount_credited: campaign.reward_amount,
        },
      ],
      { session }
    );

    await session.commitTransaction();

    // Opportunistically auto-deactivate if this was the last slot
    // (fire-and-forget — don't delay the response)
    autoDeactivateIfExhausted(campaign._id).catch((e) =>
      console.error("[GIVEAWAY] autoDeactivate error:", e.message)
    );

    console.log(
      `[GIVEAWAY] Claimed: user=${userId} campaign=${campaign._id} amount=₦${campaign.reward_amount} device=${deviceId.slice(0, 8)}...`
    );

    return res.status(200).json({
      message:         `🎉 Congratulations! ₦${campaign.reward_amount.toLocaleString()} has been credited to your wallet.`,
      amount_credited: campaign.reward_amount,
      slots_remaining: Math.max(updatedCampaign.total_winners - updatedCampaign.claimed_count, 0),
    });
  } catch (err) {
    await session.abortTransaction();

    // MongoDB duplicate key — index caught a race we missed at the app layer
    if (err.code === 11000) {
      return res.status(409).json({ message: "You have already claimed this giveaway." });
    }

    console.error("[GIVEAWAY] claimGiveaway error:", err.message);
    return res.status(500).json({ message: "Something went wrong. Please try again." });
  } finally {
    await session.endSession();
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
      .populate("campaign", "title reward_amount status")
      .lean();

    return res.status(200).json({ claims });
  } catch (err) {
    console.error("[GIVEAWAY] getClaimHistory error:", err.message);
    return res.status(500).json({ message: "Server error" });
  }
};

// ── Admin endpoints ─────────────────────────────────────────────────────────

/**
 * POST /api/admin/giveaway/campaign
 * Create a new giveaway campaign. Admin only.
 */
export const createCampaign = async (req, res) => {
  try {
    const { title, description, reward_amount, total_winners, start_time, end_time, status } =
      req.body;

    if (!title || !description || !reward_amount || !total_winners || !start_time || !end_time) {
      return res.status(400).json({ message: "All fields are required." });
    }
    if (new Date(end_time) <= new Date(start_time)) {
      return res.status(400).json({ message: "end_time must be after start_time." });
    }
    if (Number(reward_amount) < 1 || Number(total_winners) < 1) {
      return res.status(400).json({ message: "reward_amount and total_winners must be at least 1." });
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
      reward_amount:  Number(reward_amount),
      total_winners:  Number(total_winners),
      start_time:     new Date(start_time),
      end_time:       new Date(end_time),
      status:         status === "active" ? "active" : "inactive",
      created_by:     req.user.id,
    });

    return res.status(201).json({ message: "Campaign created.", campaign });
  } catch (err) {
    console.error("[GIVEAWAY] createCampaign error:", err.message);
    return res.status(500).json({ message: "Server error" });
  }
};

/**
 * PATCH /api/admin/giveaway/campaign/:id/deactivate
 * Manually deactivate a campaign.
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
      GiveawayCampaign.find()
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit)
        .lean(),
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
 * Claim analytics for a specific campaign.
 */
export const getCampaignAnalytics = async (req, res) => {
  try {
    const campaign = await GiveawayCampaign.findById(req.params.id).lean();
    if (!campaign) return res.status(404).json({ message: "Campaign not found." });

    const [totalClaims, recentClaims] = await Promise.all([
      GiveawayClaim.countDocuments({ campaign: campaign._id }),
      GiveawayClaim.find({ campaign: campaign._id })
        .sort({ createdAt: -1 })
        .limit(50)
        .populate("user", "firstName lastName email phoneNumber")
        .lean(),
    ]);

    const total_disbursed = totalClaims * campaign.reward_amount;
    const slots_remaining = Math.max(campaign.total_winners - campaign.claimed_count, 0);

    return res.status(200).json({
      campaign,
      totalClaims,
      total_disbursed,
      slots_remaining,
      recentClaims,
    });
  } catch (err) {
    console.error("[GIVEAWAY] getCampaignAnalytics error:", err.message);
    return res.status(500).json({ message: "Server error" });
  }
};
