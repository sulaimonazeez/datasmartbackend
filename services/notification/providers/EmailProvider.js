// services/notification/providers/EmailProvider.js
//
// Implements the standard provider interface: send(campaign, user).
// Reuses the existing Resend client (services/emailService.js) — no new
// email infrastructure.

import { resend } from "../../emailService.js";
import { renderCampaignEmail } from "../campaignEmailTemplate.js";
import { generateUnsubscribeToken } from "../../../utils/unsubscribeToken.js";

const FROM = process.env.EMAIL_FROM || "DataSmart <no-reply@datasmart.com.ng>";
// The unsubscribe link must point at THIS backend's deployment (it's an
// API route), not FRONTEND_URL (the React SPA) which has no idea what
// /api/preferences/unsubscribe is.
const API_BASE_URL = process.env.API_BASE_URL || process.env.CLIENT_URL || "";

// Maps a campaign's type to the preference category that governs it.
// security/transaction are intentionally NOT user-toggleable — they
// always send regardless of preference (per requirement: "Users should
// be able to unsubscribe from marketing emails while still receiving
// important transaction and security emails").
const PREFERENCE_MAP = {
  promotion: "promotions",
  announcement: "announcements",
  daily_update: "dailyUpdates",
  maintenance: "announcements",
  custom: "promotions",
};
const ALWAYS_SEND_TYPES = new Set(["security", "transaction"]);

export const channel = "email";

export async function send(campaign, user) {
  if (!user.email) {
    return { success: false, skipped: true, skipReason: "no_email_address" };
  }

  if (!ALWAYS_SEND_TYPES.has(campaign.campaignType)) {
    const prefKey = PREFERENCE_MAP[campaign.campaignType] || "promotions";
    const allowed = user.notificationPreferences?.[prefKey] ?? true;
    if (!allowed) {
      return { success: false, skipped: true, skipReason: `opted_out:${prefKey}` };
    }
  }

  const unsubscribeUrl = `${API_BASE_URL}/api/preferences/unsubscribe?token=${generateUnsubscribeToken(user._id)}`;

  try {
    await resend.emails.send({
      from: FROM,
      to: user.email,
      subject: campaign.subject || campaign.title || "DataSmart Update",
      html: renderCampaignEmail(campaign, { unsubscribeUrl, firstName: user.firstName }),
    });
    return { success: true };
  } catch (err) {
    return { success: false, error: err.message || "Email send failed" };
  }
}
