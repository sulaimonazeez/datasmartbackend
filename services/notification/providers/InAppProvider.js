// services/notification/providers/InAppProvider.js
//
// Implements the standard provider interface: send(campaign, user).
// Reuses the existing per-user Notification model — the bell icon,
// unread count, and mark-as-read endpoints all keep working unchanged.

import Notification from "../../../models/Notification.js";

// NotificationCampaign.campaignType -> Notification.type (existing enum)
const TYPE_MAP = {
  promotion: "promo",
  announcement: "system",
  daily_update: "system",
  maintenance: "alert",
  security: "security",
  transaction: "wallet",
  custom: "system",
};

export const channel = "in-app";

export async function send(campaign, user) {
  const allowed = user.notificationPreferences?.inApp ?? true;
  // Security/transaction in-app alerts still respect the in-app toggle
  // (unlike email) since they're non-disruptive and purely informational
  // here — the user can always see them via other channels too.
  if (!allowed) {
    return { success: false, skipped: true, skipReason: "opted_out:inApp" };
  }

  try {
    await Notification.create({
      user: user._id,
      title: campaign.title || campaign.subject || "DataSmart",
      body: campaign.message ? stripHtml(campaign.message) : "",
      type: TYPE_MAP[campaign.campaignType] || "system",
    });
    return { success: true };
  } catch (err) {
    return { success: false, error: err.message || "In-app notification failed" };
  }
}

// The in-app bell shows plain text, while campaign.message is rich HTML —
// strip tags for a clean inbox preview.
function stripHtml(html) {
  return String(html).replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim().slice(0, 500);
}
