// services/notification/campaignEmailTemplate.js
//
// Renders a NotificationCampaign into the same branded shell used by
// every other DataSmart email (services/emailService.js) — reuses
// header()/footer()/wrap() instead of duplicating the markup.

import { header, footer, wrap } from "../emailService.js";

const TYPE_LABELS = {
  promotion: "Promotion",
  announcement: "Announcement",
  daily_update: "Daily Update",
  maintenance: "Maintenance Notice",
  security: "Security Alert",
  transaction: "Transaction",
  custom: "Update",
};

/**
 * @param {object} campaign  A NotificationCampaign document (or plain object)
 * @param {object} opts
 * @param {string} opts.unsubscribeUrl  Pre-built one-click unsubscribe link
 * @param {string} opts.firstName       Recipient's first name, for light personalization
 */
export function renderCampaignEmail(campaign, { unsubscribeUrl, firstName = "" } = {}) {
  const subtitle = TYPE_LABELS[campaign.campaignType] || "Update";

  const greeting = firstName ? `<p style="margin:0 0 18px;color:#e2e8f0;font-size:0.95rem;">Hi ${firstName},</p>` : "";

  const banner = campaign.bannerImageUrl
    ? `<div style="margin-bottom:24px;"><img src="${campaign.bannerImageUrl}" alt="" width="100%" style="display:block;border-radius:12px;max-width:100%;"/></div>`
    : "";

  const cta = campaign.ctaText && campaign.ctaUrl
    ? `<div style="text-align:center;margin:28px 0 8px;">
         <a href="${campaign.ctaUrl}"
           style="display:inline-block;background:linear-gradient(135deg,#F0A500,#FFD166);color:#000;font-weight:800;font-size:0.92rem;text-decoration:none;padding:14px 34px;border-radius:12px;">
           ${campaign.ctaText}
         </a>
       </div>`
    : "";

  const unsubscribeRow = unsubscribeUrl
    ? `<p style="margin:0;color:#4B5563;font-size:0.68rem;">
         <a href="${unsubscribeUrl}" style="color:#6B7394;text-decoration:underline;">Unsubscribe from marketing emails</a>
       </p>`
    : "";

  return wrap(`
    ${header(subtitle)}
    <tr><td style="padding:40px;">
      ${greeting}
      ${campaign.title ? `<h1 style="margin:0 0 18px;font-size:1.35rem;color:#fff;font-weight:800;">${campaign.title}</h1>` : ""}
      ${banner}
      <div style="color:#cbd5e1;font-size:0.92rem;line-height:1.75;">
        ${campaign.message || ""}
      </div>
      ${cta}
    </td></tr>
    <tr><td style="padding:0 40px 24px;text-align:center;">
      ${unsubscribeRow}
    </td></tr>
    ${footer()}
  `);
}
