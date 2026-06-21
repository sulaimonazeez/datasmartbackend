// models/CampaignRecipient.js
//
// One row per (campaign, user, channel). This IS the queue: instead of
// BullMQ + Redis (no Redis in this stack, and Vercel serverless can't
// run a long-lived worker process), pending rows just sit in Mongo and
// get picked up in small batches by a cron-triggered HTTP endpoint
// (see controllers/cron/notificationCronController.js). State lives in
// the DB, so it naturally survives restarts/redeploys.
//
// The unique compound index on (campaign, user, channel) is what
// prevents duplicate sends — queueing is an upsert, so re-running the
// "materialize recipients" step for the same campaign is always safe.

import mongoose from "mongoose";

const campaignRecipientSchema = new mongoose.Schema(
  {
    campaign: { type: mongoose.Schema.Types.ObjectId, ref: "NotificationCampaign", required: true },
    user: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    channel: { type: String, enum: ["email", "in-app", "sms", "push"], required: true },

    status: {
      type: String,
      enum: ["pending", "processing", "sent", "failed", "skipped"],
      default: "pending",
    },

    attempts: { type: Number, default: 0 },
    lastError: { type: String, default: null },
    // "skipped" is used when a user's preferences exclude this category —
    // kept as a row (not just omitted) so stats/history stay accurate.
    skipReason: { type: String, default: null },

    sentAt: { type: Date, default: null },
    // Claims a row for processing so two overlapping cron invocations
    // can't both pick it up — see NotificationEngine.processBatch().
    lockedAt: { type: Date, default: null },
  },
  { timestamps: true }
);

campaignRecipientSchema.index({ campaign: 1, user: 1, channel: 1 }, { unique: true });
campaignRecipientSchema.index({ status: 1, lockedAt: 1, campaign: 1 });

const CampaignRecipient = mongoose.model("CampaignRecipient", campaignRecipientSchema);

export default CampaignRecipient;
