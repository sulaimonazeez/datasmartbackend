// services/notification/providers/PushProvider.js
//
// Web Push delivery via the `web-push` npm package (VAPID protocol).
//
// How it fits into the engine:
//   NotificationEngine.processBatch() calls provider.send(campaign, user)
//   for every CampaignRecipient row whose channel === "push".
//   This provider fans out to ALL active PushSubscription docs for that
//   user (one user can be subscribed from multiple browsers/devices).
//
// VAPID env vars required (set in Vercel / .env):
//   VAPID_PUBLIC_KEY   — base64url public key  (generate once, see README)
//   VAPID_PRIVATE_KEY  — base64url private key (keep secret)
//   VAPID_SUBJECT      — mailto: or https: contact URL
//                        e.g. "mailto:support@datasmart.com.ng"
//
// Generate a key pair once with:
//   node -e "const wp=require('web-push'); const k=wp.generateVAPIDKeys(); console.log(k);"
// Then set both values as env vars and also paste the public key into
// the frontend's VITE_VAPID_PUBLIC_KEY env var.
//
// HTTP 410 Gone response from a push service means the browser has
// permanently unsubscribed (cleared data, revoked permission). We mark
// those subscriptions inactive so they're never retried.

import webpush from "web-push";
import PushSubscription from "../../../models/PushSubscription.js";

export const channel = "push";

// ── Configure VAPID once at module load ──────────────────────────────────

const VAPID_PUBLIC_KEY  = process.env.VAPID_PUBLIC_KEY;
const VAPID_PRIVATE_KEY = process.env.VAPID_PRIVATE_KEY;
const VAPID_SUBJECT     = process.env.VAPID_SUBJECT || "mailto:support@datasmart.com.ng";

if (!VAPID_PUBLIC_KEY || !VAPID_PRIVATE_KEY) {
  console.error(
    "[PUSH] VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY are not set. " +
    "Push notifications will fail. Generate keys with: " +
    "node -e \"const wp=require('web-push'); console.log(wp.generateVAPIDKeys());\""
  );
} else {
  webpush.setVapidDetails(VAPID_SUBJECT, VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY);
}

// ── Build the push payload from a NotificationCampaign ──────────────────

function buildPayload(campaign) {
  return JSON.stringify({
    title:   campaign.title   || "DataSmart",
    body:    campaign.message
               ? campaign.message.replace(/<[^>]+>/g, "").slice(0, 200) // strip HTML tags
               : "You have a new notification",
    icon:    "/datasmart.png",
    badge:   "/datasmart.png",
    url:     campaign.ctaUrl  || "/notifications",
    tag:     `datasmart-campaign-${campaign._id}`,
    actions: campaign.ctaText && campaign.ctaUrl
      ? [{ action: "open", title: campaign.ctaText }]
      : [],
  });
}

// ── Main send function ───────────────────────────────────────────────────

/**
 * send(campaign, user) → { success, skipped, error? }
 *
 * Fans out to every active PushSubscription for the user.
 * Returns success:true if at least one subscription was delivered.
 * Returns skipped:true if the user has no active push subscriptions.
 */
export async function send(campaign, user) {
  // Check VAPID config
  if (!VAPID_PUBLIC_KEY || !VAPID_PRIVATE_KEY) {
    return { success: false, error: "VAPID keys not configured." };
  }

  // Check user push preference
  if (user.notificationPreferences?.inApp === false) {
    return { success: false, skipped: true, skipReason: "User opted out of notifications" };
  }

  // Load all active push subscriptions for this user
  const subscriptions = await PushSubscription.find({
    user:     user._id,
    isActive: true,
  }).lean();

  if (subscriptions.length === 0) {
    return {
      success: false,
      skipped: true,
      skipReason: "No active push subscriptions for this user",
    };
  }

  const payload = buildPayload(campaign);
  const options = {
    TTL: 24 * 60 * 60, // message lives on push server for 24h if device is offline
    urgency: "normal",
  };

  let delivered = 0;
  let failed    = 0;

  await Promise.all(
    subscriptions.map(async (sub) => {
      try {
        await webpush.sendNotification(
          { endpoint: sub.endpoint, keys: sub.keys },
          payload,
          options
        );

        // Update lastUsedAt
        await PushSubscription.updateOne(
          { _id: sub._id },
          { $set: { lastUsedAt: new Date() } }
        );

        delivered++;
      } catch (err) {
        // 410 Gone = browser permanently unsubscribed
        // 404 Not Found = endpoint no longer valid
        if (err.statusCode === 410 || err.statusCode === 404) {
          await PushSubscription.updateOne(
            { _id: sub._id },
            { $set: { isActive: false } }
          );
          console.log(`[PUSH] Marked subscription inactive (${err.statusCode}): ${sub.endpoint.slice(0, 60)}…`);
        } else {
          console.error(`[PUSH] Delivery error (${err.statusCode}):`, err.message);
          failed++;
        }
      }
    })
  );

  if (delivered > 0) {
    return { success: true };
  }

  if (failed > 0) {
    return { success: false, error: `All ${subscriptions.length} push delivery attempts failed.` };
  }

  // All were 410/404 — subscriptions expired
  return {
    success: false,
    skipped: true,
    skipReason: "All push subscriptions were expired and have been cleaned up.",
  };
}

// ── Utility: send a single ad-hoc push to one user (used for transaction
//    alerts — not campaign broadcasts). Import and call directly.
//
//  Usage:
//    import { sendDirectPush } from "../services/notification/providers/PushProvider.js";
//    await sendDirectPush(userId, { title: "💸 Airtime Sent", body: "₦200 airtime delivered", url: "/history" });
//
export async function sendDirectPush(userId, { title, body, url = "/notifications", tag }) {
  if (!VAPID_PUBLIC_KEY || !VAPID_PRIVATE_KEY) return;

  const subscriptions = await PushSubscription.find({
    user: userId, isActive: true,
  }).lean();

  if (!subscriptions.length) return;

  const payload = JSON.stringify({
    title: title || "DataSmart",
    body:  body  || "",
    icon:  "/datasmart.png",
    badge: "/datasmart.png",
    url,
    tag:   tag || `datasmart-direct-${Date.now()}`,
  });

  await Promise.all(
    subscriptions.map(async (sub) => {
      try {
        await webpush.sendNotification(
          { endpoint: sub.endpoint, keys: sub.keys },
          payload,
          { TTL: 60 * 60, urgency: "high" } // 1h TTL, high urgency for transaction alerts
        );
        await PushSubscription.updateOne({ _id: sub._id }, { $set: { lastUsedAt: new Date() } });
      } catch (err) {
        if (err.statusCode === 410 || err.statusCode === 404) {
          await PushSubscription.updateOne({ _id: sub._id }, { $set: { isActive: false } });
        }
      }
    })
  );
}
