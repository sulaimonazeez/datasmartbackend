// controllers/admin/notificationCampaignController.js
//
// Admin-facing CRUD + lifecycle actions for the Notification Center.
// All routes here are mounted behind verifyToken + isAdmin (see
// routes/admin/notificationCampaignRoutes.js).

import mongoose from "mongoose";
import NotificationCampaign, { CHANNELS } from "../../models/NotificationCampaign.js";
import CampaignRecipient from "../../models/CampaignRecipient.js";
import User from "../../models/UserDb.js";
import { sanitizeCampaignHtml, sanitizePlainText } from "../../utils/sanitizeHtml.js";
import { resolveAudienceQuery, queueCampaign } from "../../services/notification/NotificationEngine.js";
import { renderCampaignEmail } from "../../services/notification/campaignEmailTemplate.js";

const ALLOWED_FIELDS = [
  "title", "subject", "message", "bannerImageUrl", "ctaText", "ctaUrl",
  "campaignType", "channels", "audience", "sendOption", "scheduledAt",
  "isRecurring", "recurrence",
];

function pickAndSanitize(body) {
  const out = {};
  for (const key of ALLOWED_FIELDS) {
    if (body[key] === undefined) continue;
    out[key] = body[key];
  }
  if (out.title) out.title = sanitizePlainText(out.title);
  if (out.subject) out.subject = sanitizePlainText(out.subject);
  if (out.ctaText) out.ctaText = sanitizePlainText(out.ctaText);
  if (out.message) out.message = sanitizeCampaignHtml(out.message);
  return out;
}

function validateCampaignInput(data) {
  if (data.channels) {
    if (!Array.isArray(data.channels) || data.channels.length === 0) {
      return "At least one channel must be selected.";
    }
    if (data.channels.some((c) => !CHANNELS.includes(c))) {
      return `channels must only contain: ${CHANNELS.join(", ")}`;
    }
    if (data.channels.includes("email") && !data.subject) {
      return "subject is required when the email channel is selected.";
    }
  }
  if (data.sendOption === "scheduled" && !data.scheduledAt) {
    return "scheduledAt is required when sendOption is 'scheduled'.";
  }
  if (data.audience?.segment === "selected" && (!data.audience.userIds || data.audience.userIds.length === 0)) {
    return "audience.userIds is required when audience.segment is 'selected'.";
  }
  return null;
}

// ── CREATE ──────────────────────────────────────────────────────
export const createCampaign = async (req, res) => {
  try {
    const data = pickAndSanitize(req.body);
    const error = validateCampaignInput(data);
    if (error) return res.status(400).json({ message: error });

    const status = data.sendOption === "scheduled" ? "scheduled" : "draft";

    const campaign = await NotificationCampaign.create({
      ...data,
      status,
      createdBy: req.user.id,
    });

    res.status(201).json({ success: true, campaign });
  } catch (err) {
    console.error("[CREATE CAMPAIGN]", err.message);
    res.status(500).json({ message: err.message });
  }
};

// ── LIST (paginated) ─────────────────────────────────────────────
export const listCampaigns = async (req, res) => {
  try {
    const page = Math.max(1, Number(req.query.page) || 1);
    const limit = Math.min(100, Number(req.query.limit) || 20);
    const filter = {};
    if (req.query.status) filter.status = req.query.status;
    if (req.query.campaignType) filter.campaignType = req.query.campaignType;

    const [campaigns, total] = await Promise.all([
      NotificationCampaign.find(filter)
        .sort({ createdAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .populate("createdBy", "firstName lastName email"),
      NotificationCampaign.countDocuments(filter),
    ]);

    res.json({ success: true, campaigns, total, page, pages: Math.ceil(total / limit) });
  } catch (err) {
    console.error("[LIST CAMPAIGNS]", err.message);
    res.status(500).json({ message: err.message });
  }
};

// ── GET ONE (with live stats) ─────────────────────────────────────
export const getCampaign = async (req, res) => {
  try {
    const campaign = await NotificationCampaign.findById(req.params.id).populate("createdBy", "firstName lastName email");
    if (!campaign) return res.status(404).json({ message: "Campaign not found" });

    const deliveryPercent = campaign.stats.totalRecipients
      ? Math.round(((campaign.stats.sent + campaign.stats.skipped) / (campaign.stats.totalRecipients * campaign.channels.length)) * 100)
      : 0;

    res.json({ success: true, campaign, deliveryPercent });
  } catch (err) {
    console.error("[GET CAMPAIGN]", err.message);
    res.status(500).json({ message: err.message });
  }
};

// ── UPDATE (drafts/scheduled only — sending/completed campaigns are locked) ──
export const updateCampaign = async (req, res) => {
  try {
    const campaign = await NotificationCampaign.findById(req.params.id);
    if (!campaign) return res.status(404).json({ message: "Campaign not found" });
    if (!["draft", "scheduled"].includes(campaign.status)) {
      return res.status(400).json({ message: `Cannot edit a campaign with status "${campaign.status}".` });
    }

    const data = pickAndSanitize(req.body);
    const error = validateCampaignInput({ ...campaign.toObject(), ...data });
    if (error) return res.status(400).json({ message: error });

    Object.assign(campaign, data);
    campaign.status = data.sendOption === "scheduled" ? "scheduled" : campaign.status === "scheduled" ? "draft" : campaign.status;
    await campaign.save();

    res.json({ success: true, campaign });
  } catch (err) {
    console.error("[UPDATE CAMPAIGN]", err.message);
    res.status(500).json({ message: err.message });
  }
};

// ── DELETE (drafts/scheduled/completed/failed — not while actively sending) ──
export const deleteCampaign = async (req, res) => {
  try {
    const campaign = await NotificationCampaign.findById(req.params.id);
    if (!campaign) return res.status(404).json({ message: "Campaign not found" });
    if (campaign.status === "sending") {
      return res.status(400).json({ message: "Cannot delete a campaign while it is sending." });
    }

    await CampaignRecipient.deleteMany({ campaign: campaign._id });
    await campaign.deleteOne();

    res.json({ success: true });
  } catch (err) {
    console.error("[DELETE CAMPAIGN]", err.message);
    res.status(500).json({ message: err.message });
  }
};

// ── DUPLICATE ──────────────────────────────────────────────────
export const duplicateCampaign = async (req, res) => {
  try {
    const original = await NotificationCampaign.findById(req.params.id).lean();
    if (!original) return res.status(404).json({ message: "Campaign not found" });

    delete original._id;
    delete original.createdAt;
    delete original.updatedAt;
    delete original.sentAt;

    const copy = await NotificationCampaign.create({
      ...original,
      title: `${original.title} (Copy)`,
      status: "draft",
      sendOption: "draft",
      scheduledAt: null,
      stats: { totalRecipients: 0, sent: 0, failed: 0, skipped: 0, pending: 0 },
      createdBy: req.user.id,
    });

    res.status(201).json({ success: true, campaign: copy });
  } catch (err) {
    console.error("[DUPLICATE CAMPAIGN]", err.message);
    res.status(500).json({ message: err.message });
  }
};

// ── PREVIEW (renders the email template with no send + sample audience count) ──
export const previewCampaign = async (req, res) => {
  try {
    const campaign = req.params.id
      ? await NotificationCampaign.findById(req.params.id).lean()
      : pickAndSanitize(req.body);
    if (!campaign) return res.status(404).json({ message: "Campaign not found" });

    const sampleUser = await User.findOne(resolveAudienceQuery(campaign.audience)).select("firstName").lean();
    const html = renderCampaignEmail(campaign, {
      firstName: sampleUser?.firstName || "there",
      unsubscribeUrl: "#",
    });

    const estimatedRecipients = await User.countDocuments(resolveAudienceQuery(campaign.audience || {}));

    res.json({ success: true, html, estimatedRecipients });
  } catch (err) {
    console.error("[PREVIEW CAMPAIGN]", err.message);
    res.status(500).json({ message: err.message });
  }
};

// ── SEND NOW ────────────────────────────────────────────────────
export const sendCampaignNow = async (req, res) => {
  try {
    const campaign = await NotificationCampaign.findById(req.params.id);
    if (!campaign) return res.status(404).json({ message: "Campaign not found" });
    if (!["draft", "scheduled"].includes(campaign.status)) {
      return res.status(400).json({ message: `Campaign already ${campaign.status}.` });
    }

    campaign.sendOption = "now";
    campaign.scheduledAt = null;
    campaign.status = "queued";
    await campaign.save();

    // Materialize the recipient queue immediately. Actual sending still
    // happens via the cron-driven processBatch() — this just kicks the
    // queue from empty to populated so the very next cron tick starts
    // sending instead of waiting for a "dispatch" pass.
    const result = await queueCampaign(campaign._id);

    res.json({ success: true, message: "Campaign queued for sending.", ...result });
  } catch (err) {
    console.error("[SEND CAMPAIGN]", err.message);
    res.status(500).json({ message: err.message });
  }
};

// ── SCHEDULE ────────────────────────────────────────────────────
export const scheduleCampaign = async (req, res) => {
  try {
    const { scheduledAt } = req.body;
    if (!scheduledAt) return res.status(400).json({ message: "scheduledAt is required." });

    const campaign = await NotificationCampaign.findById(req.params.id);
    if (!campaign) return res.status(404).json({ message: "Campaign not found" });
    if (campaign.status !== "draft") {
      return res.status(400).json({ message: `Cannot schedule a campaign with status "${campaign.status}".` });
    }

    campaign.sendOption = "scheduled";
    campaign.scheduledAt = new Date(scheduledAt);
    campaign.status = "scheduled";
    await campaign.save();

    res.json({ success: true, campaign });
  } catch (err) {
    console.error("[SCHEDULE CAMPAIGN]", err.message);
    res.status(500).json({ message: err.message });
  }
};

// ── ENABLE/DISABLE a daily recurring campaign ─────────────────────
// Separate from updateCampaign() on purpose: a recurring campaign sits
// at status "completed" between runs most of the day, and the admin
// needs to be able to pause/resume it (Requirement 7) without that
// being blocked by the draft/scheduled-only edit lock above.
export const toggleRecurrence = async (req, res) => {
  try {
    const { enabled } = req.body;
    if (typeof enabled !== "boolean") return res.status(400).json({ message: "enabled (boolean) is required." });

    const campaign = await NotificationCampaign.findById(req.params.id);
    if (!campaign) return res.status(404).json({ message: "Campaign not found" });
    if (!campaign.isRecurring) return res.status(400).json({ message: "This campaign is not a recurring campaign." });

    campaign.recurrence.enabled = enabled;
    await campaign.save();

    res.json({ success: true, campaign });
  } catch (err) {
    console.error("[TOGGLE RECURRENCE]", err.message);
    res.status(500).json({ message: err.message });
  }
};
export const cancelCampaign = async (req, res) => {
  try {
    const campaign = await NotificationCampaign.findById(req.params.id);
    if (!campaign) return res.status(404).json({ message: "Campaign not found" });
    if (!["scheduled", "draft"].includes(campaign.status)) {
      return res.status(400).json({ message: `Cannot cancel a campaign with status "${campaign.status}".` });
    }
    campaign.status = "cancelled";
    await campaign.save();
    res.json({ success: true, campaign });
  } catch (err) {
    console.error("[CANCEL CAMPAIGN]", err.message);
    res.status(500).json({ message: err.message });
  }
};
