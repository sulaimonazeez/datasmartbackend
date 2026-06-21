// services/notification/NotificationEngine.js
//
// The core orchestrator described in the spec as "every message in
// Paystar should pass through ONE Notification Service." Three jobs:
//
//   1. resolveAudienceQuery() — turn a campaign's audience definition
//      into a Mongo filter (never loads users into memory itself).
//   2. queueCampaign()        — stream matching users in pages and
//      upsert CampaignRecipient rows for each selected channel. This
//      is the "materialize the queue" step.
//   3. processBatch()         — claim a small batch of pending
//      CampaignRecipient rows and actually send them via the right
//      provider. Designed to be called repeatedly by a cron-triggered
//      HTTP endpoint (see controllers/cron/notificationCronController.js)
//      rather than running as a persistent worker.

import mongoose from "mongoose";
import User from "../../models/UserDb.js";
import NotificationCampaign from "../../models/NotificationCampaign.js";
import CampaignRecipient from "../../models/CampaignRecipient.js";

import * as EmailProvider from "./providers/EmailProvider.js";
import * as InAppProvider from "./providers/InAppProvider.js";
import * as SmsProvider from "./providers/SmsProvider.js";
import * as PushProvider from "./providers/PushProvider.js";

const PROVIDERS = {
  email: EmailProvider,
  "in-app": InAppProvider,
  sms: SmsProvider,
  push: PushProvider,
};

const AUDIENCE_PAGE_SIZE = 1000; // users read from Mongo per page while materializing the queue
const STALE_LOCK_MS = 5 * 60 * 1000; // a "processing" row older than this is assumed crashed/timed-out and gets re-claimed

// ── 1. Audience resolution ──────────────────────────────────────
export function resolveAudienceQuery(audience = {}) {
  switch (audience.segment) {
    case "all":
      return {};
    case "verified":
      return { isVerified: true };
    case "active":
      return { isActive: true };
    case "selected":
      return { _id: { $in: audience.userIds || [] } };
    case "filtered": {
      const q = {};
      if (audience.filters?.signupAfter) q.createdAt = { ...q.createdAt, $gte: new Date(audience.filters.signupAfter) };
      if (audience.filters?.signupBefore) q.createdAt = { ...q.createdAt, $lte: new Date(audience.filters.signupBefore) };
      if (audience.filters?.role) q.role = audience.filters.role;
      return q;
    }
    default:
      return {};
  }
}

// ── 2. Queue materialization ────────────────────────────────────
// Streams the audience using a cursor (never `User.find(query)` without
// a cursor/pagination — required for >100k users) and bulk-upserts
// CampaignRecipient rows. Upsert + the unique (campaign,user,channel)
// index means calling this twice for the same campaign is a no-op for
// rows that already exist — safe to retry.
export async function queueCampaign(campaignId) {
  const campaign = await NotificationCampaign.findById(campaignId);
  if (!campaign) throw new Error("Campaign not found");

  const query = resolveAudienceQuery(campaign.audience);
  const cursor = User.find(query).select("_id").lean().cursor({ batchSize: AUDIENCE_PAGE_SIZE });

  let buffer = [];
  let totalRecipients = 0;

  const flush = async () => {
    if (buffer.length === 0) return;
    try {
      await CampaignRecipient.insertMany(buffer, { ordered: false });
    } catch (err) {
      // Duplicate-key errors (code 11000) are expected on retry — every
      // other error should still surface.
      if (err.code !== 11000 && !(err.writeErrors?.every((e) => e.code === 11000))) {
        throw err;
      }
    }
    buffer = [];
  };

  for await (const user of cursor) {
    for (const channel of campaign.channels) {
      buffer.push({ campaign: campaign._id, user: user._id, channel, status: "pending" });
    }
    totalRecipients += 1;
    if (buffer.length >= AUDIENCE_PAGE_SIZE) await flush();
  }
  await flush();

  campaign.status = "sending";
  campaign.stats.totalRecipients = totalRecipients;
  campaign.stats.pending = totalRecipients * campaign.channels.length;
  if (!campaign.sentAt) campaign.sentAt = new Date();
  await campaign.save();

  return { totalRecipients, channelCount: campaign.channels.length };
}

// ── 3. Batch processing ──────────────────────────────────────────
// Atomically claims up to `limit` pending rows for ONE campaign (one
// findOneAndUpdate per row — no multi-document transaction needed,
// works on any Mongo deployment incl. non-replica-set). Each call is
// safe to run concurrently from overlapping cron invocations.
async function claimBatch(campaignId, limit) {
  const staleBefore = new Date(Date.now() - STALE_LOCK_MS);
  const claimed = [];

  for (let i = 0; i < limit; i++) {
    const row = await CampaignRecipient.findOneAndUpdate(
      {
        campaign: campaignId,
        status: { $in: ["pending", "processing"] },
        $or: [{ lockedAt: null }, { lockedAt: { $lt: staleBefore } }],
      },
      { status: "processing", lockedAt: new Date() },
      { sort: { _id: 1 }, new: true }
    );
    if (!row) break;
    claimed.push(row);
  }
  return claimed;
}

export async function processBatch(campaignId, limit = Number(process.env.NOTIFICATION_BATCH_SIZE || 200)) {
  const campaign = await NotificationCampaign.findById(campaignId);
  if (!campaign) return { processed: 0, done: true };

  const rows = await claimBatch(campaignId, limit);
  if (rows.length === 0) {
    await finalizeIfDone(campaign);
    return { processed: 0, done: true };
  }

  const userIds = rows.map((r) => r.user);
  const users = await User.find({ _id: { $in: userIds } }).lean();
  const userMap = new Map(users.map((u) => [String(u._id), u]));

  let sent = 0, failed = 0, skipped = 0;

  // Bounded concurrency: sending 200 emails one-at-a-time risks running
  // past the serverless function's timeout. Fan out in small groups
  // instead of fully sequential or fully parallel (which could trip
  // the email provider's own rate limits).
  const CONCURRENCY = Number(process.env.NOTIFICATION_SEND_CONCURRENCY || 10);
  for (let i = 0; i < rows.length; i += CONCURRENCY) {
    const slice = rows.slice(i, i + CONCURRENCY);
    await Promise.all(
      slice.map(async (row) => {
        const user = userMap.get(String(row.user));
        if (!user) {
          row.status = "failed";
          row.lastError = "User no longer exists";
          failed++;
        } else {
          const provider = PROVIDERS[row.channel];
          const result = await provider.send(campaign, user);
          if (result.success) {
            row.status = "sent";
            row.sentAt = new Date();
            sent++;
          } else if (result.skipped) {
            row.status = "skipped";
            row.skipReason = result.skipReason || "skipped";
            skipped++;
          } else {
            row.attempts += 1;
            row.lastError = result.error || "Unknown error";
            row.status = row.attempts >= 3 ? "failed" : "pending";
            row.lockedAt = null;
            if (row.status === "failed") failed++;
          }
        }
        await row.save();
      })
    );
  }

  await NotificationCampaign.updateOne(
    { _id: campaign._id },
    {
      $inc: {
        "stats.sent": sent,
        "stats.failed": failed,
        "stats.skipped": skipped,
        "stats.pending": -(sent + failed + skipped),
      },
    }
  );

  const refreshed = await NotificationCampaign.findById(campaignId);
  await finalizeIfDone(refreshed);

  return { processed: rows.length, sent, failed, skipped, done: false };
}

async function finalizeIfDone(campaign) {
  if (campaign.status !== "sending") return;
  const remaining = await CampaignRecipient.countDocuments({
    campaign: campaign._id,
    status: { $in: ["pending", "processing"] },
  });
  if (remaining === 0) {
    campaign.status = campaign.stats.sent > 0 || campaign.stats.skipped > 0 ? "completed" : "failed";
    await campaign.save();
  }
}

// ── Dispatch: finds campaigns whose scheduled/recurring time has come ──
// and kicks off queueCampaign() for them. Called by the cron endpoint
// alongside processBatch() — see notificationCronController.js.
export async function dispatchDueCampaigns() {
  const now = new Date();
  const dueScheduled = await NotificationCampaign.find({
    status: "scheduled",
    scheduledAt: { $lte: now },
  });

  const queued = [];
  for (const campaign of dueScheduled) {
    await queueCampaign(campaign._id);
    queued.push(campaign._id);
  }

  // Daily recurring campaigns (Requirement 7): re-queue once per
  // Africa/Lagos calendar day at the configured time.
  const todayLagos = new Date().toLocaleDateString("en-CA", { timeZone: "Africa/Lagos" }); // "YYYY-MM-DD"
  const nowLagosHHmm = new Date().toLocaleTimeString("en-GB", { timeZone: "Africa/Lagos", hour: "2-digit", minute: "2-digit" });

  const recurringDue = await NotificationCampaign.find({
    isRecurring: true,
    "recurrence.enabled": true,
    "recurrence.lastQueuedDate": { $ne: todayLagos },
    "recurrence.timeOfDay": { $lte: nowLagosHHmm },
  });

  for (const campaign of recurringDue) {
    // Reset stats for this run, then materialize a fresh recipient batch.
    campaign.status = "scheduled";
    campaign.stats = { totalRecipients: 0, sent: 0, failed: 0, skipped: 0, pending: 0 };
    campaign.recurrence.lastQueuedDate = todayLagos;
    await campaign.save();
    await queueCampaign(campaign._id);
    queued.push(campaign._id);
  }

  return { queuedCampaignIds: queued };
}

// ── Used by campaigns currently "sending" to keep processing across
//    multiple cron ticks until their queue is drained ──────────────
export async function getActiveCampaignIds() {
  const docs = await NotificationCampaign.find({ status: "sending" }).select("_id").lean();
  return docs.map((d) => d._id);
}
