// models/NotificationCampaign.js
//
// A NotificationCampaign is an admin-authored broadcast: "send THIS
// content, over THESE channels, to THIS audience, at THIS time."
//
// It is intentionally separate from `Notification.js` (which is the
// per-user in-app inbox row). When a campaign's "in-app" channel fires
// for a given user, the engine creates a normal `Notification` doc for
// that user — the existing notification bell UI keeps working unchanged.
//
// Registered with the admin model registry like every other model here.

import mongoose from "mongoose";
import { registerModel } from "../admin/adminRegistry.js";

const CHANNELS = ["email", "in-app", "sms", "push"];

const notificationCampaignSchema = new mongoose.Schema(
  {
    // ── Identity / content ─────────────────────────────────────
    title: { type: String, required: true, trim: true }, // internal name shown in admin list
    subject: { type: String, trim: true }, // email subject line (required if "email" channel selected — validated in controller)
    message: { type: String, default: "" }, // rich-text HTML body (sanitized before save — see utils/sanitizeHtml.js)
    bannerImageUrl: { type: String, default: null },
    ctaText: { type: String, default: null },
    ctaUrl: { type: String, default: null },

    campaignType: {
      type: String,
      enum: [
        "promotion",
        "announcement",
        "daily_update",
        "maintenance",
        "security",
        "transaction",
        "custom",
      ],
      default: "custom",
    },

    // ── Channels (architecture-ready for sms/push; only email + in-app
    //    are actually implemented today — see services/notification/) ──
    channels: {
      type: [{ type: String, enum: CHANNELS }],
      default: ["email"],
      validate: {
        validator: (arr) => Array.isArray(arr) && arr.length > 0,
        message: "At least one channel must be selected.",
      },
    },

    // ── Audience ────────────────────────────────────────────────
    audience: {
      segment: {
        type: String,
        enum: ["all", "verified", "active", "selected", "filtered"],
        default: "all",
      },
      // used when segment === "selected"
      userIds: [{ type: mongoose.Schema.Types.ObjectId, ref: "User" }],
      // used when segment === "filtered" — kept intentionally small/practical,
      // see NotificationEngine.resolveAudienceQuery() for supported keys
      filters: {
        signupAfter: Date,
        signupBefore: Date,
        role: String, // "user" | "staff" | "admin"
      },
    },

    // ── Scheduling / lifecycle ──────────────────────────────────
    sendOption: {
      type: String,
      enum: ["draft", "now", "scheduled"],
      default: "draft",
    },
    scheduledAt: { type: Date, default: null },

    // Daily recurring automated email support (Requirement 7 / "Daily
    // Automated Notifications"). When isRecurring is true, the engine
    // re-queues this same campaign every day at recurrence.timeOfDay
    // (24h "HH:mm", Africa/Lagos) instead of sending once.
    isRecurring: { type: Boolean, default: false },
    recurrence: {
      enabled: { type: Boolean, default: false },
      timeOfDay: { type: String, default: "08:00" }, // "HH:mm" in Africa/Lagos
      lastQueuedDate: { type: String, default: null }, // "YYYY-MM-DD" in Africa/Lagos, dedupe guard
    },

    status: {
      type: String,
      enum: ["draft", "scheduled", "queued", "sending", "completed", "failed", "cancelled"],
      default: "draft",
    },

    // ── Stats (denormalized counters, updated as recipients resolve —
    //    avoids a COUNT query over potentially huge recipient sets) ──
    stats: {
      totalRecipients: { type: Number, default: 0 },
      sent: { type: Number, default: 0 },
      failed: { type: Number, default: 0 },
      skipped: { type: Number, default: 0 }, // excluded by user preference (opt-out) — not a failure
      pending: { type: Number, default: 0 },
    },

    sentAt: { type: Date, default: null },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    metadata: { type: mongoose.Schema.Types.Mixed, default: {} },
  },
  { timestamps: true }
);

notificationCampaignSchema.index({ status: 1, scheduledAt: 1 });
notificationCampaignSchema.index({ isRecurring: 1, "recurrence.enabled": 1 });

const NotificationCampaign = mongoose.model("NotificationCampaign", notificationCampaignSchema);
registerModel("NotificationCampaign", NotificationCampaign);

export default NotificationCampaign;
export { CHANNELS };
