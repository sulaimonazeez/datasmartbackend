// ═══════════════════════════════════════════════════════════
// DataSmart — Email Service
// All transactional emails in one place
// Provider: Resend
// ═══════════════════════════════════════════════════════════

import { Resend } from "resend";

export const resend = new Resend(process.env.RESEND_API_KEY);

// Use your verified domain once set up in Resend dashboard
// Until then, onboarding@resend.dev works for testing
const FROM    = process.env.EMAIL_FROM    || "DataSmart <no-reply@datasmart.com.ng>"
const SITE    = process.env.FRONTEND_URL  || "https://datasmart.com.ng";
const SUPPORT = process.env.SUPPORT_EMAIL || "support@datasmart.com.ng";

// ── Shared brand header / footer HTML ─────────────────────
// Exported so other modules (e.g. the Notification Center's campaign
// email template) can reuse the exact same DataSmart branding instead of
// duplicating it.
export const header = (subtitle = "Your VTU Platform") => `
  <tr>
    <td style="background:linear-gradient(135deg,#F0A500,#FFD166);padding:32px 40px;text-align:center;">
      <div style="font-size:1.6rem;font-weight:900;color:#000;letter-spacing:0.05em;">DataSmart</div>
      <div style="font-size:0.76rem;color:rgba(0,0,0,0.6);font-weight:600;letter-spacing:0.12em;text-transform:uppercase;margin-top:4px;">${subtitle}</div>
    </td>
  </tr>`;

export const footer = () => `
  <tr>
    <td style="background:#060810;padding:22px 40px;border-top:1px solid rgba(240,165,0,0.08);text-align:center;">
      <p style="margin:0 0 6px;color:#4B5563;font-size:0.75rem;">
        <a href="${SITE}" style="color:#F0A500;text-decoration:none;">datasmart.com.ng</a>
        &nbsp;·&nbsp;
        <a href="mailto:${SUPPORT}" style="color:#F0A500;text-decoration:none;">${SUPPORT}</a>
      </p>
      <p style="margin:0;color:#374151;font-size:0.7rem;">© ${new Date().getFullYear()} DataSmart. All rights reserved.</p>
    </td>
  </tr>`;

export const wrap = (rows) => `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8"/>
  <meta name="viewport" content="width=device-width,initial-scale=1"/>
  <title>DataSmart</title>
</head>
<body style="margin:0;padding:0;background:#060810;font-family:'Segoe UI',Arial,sans-serif;">
  <table width="100%" cellpadding="0" cellspacing="0" style="background:#060810;padding:40px 16px;">
    <tr><td align="center">
      <table width="100%" cellpadding="0" cellspacing="0"
        style="max-width:580px;background:#0A0E1A;border:1px solid rgba(240,165,0,0.15);border-radius:20px;overflow:hidden;">
        ${rows}
      </table>
    </td></tr>
  </table>
</body>
</html>`;

// ── Helper: format Naira ───────────────────────────────────
export function naira(amount) {
  return "₦" + Number(amount).toLocaleString("en-NG", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

// ── Helper: format date/time ──────────────────────────────
export function fmtDate(date = new Date()) {
  return new Date(date).toLocaleString("en-NG", {
    timeZone: "Africa/Lagos",
    weekday: "short", day: "numeric", month: "short", year: "numeric",
    hour: "2-digit", minute: "2-digit",
  }) + " WAT";
}


// ═══════════════════════════════════════════════════════════
// 1. WELCOME EMAIL  —  sent on successful signup
// ═══════════════════════════════════════════════════════════
export async function sendWelcomeEmail({ to, firstName }) {
  const features = [
    ["⚡", "Instant Data & Airtime",    "All networks — MTN, Airtel, Glo, 9mobile"],
    ["📺", "Bill Payments",              "DSTV, GOtv, Startimes, electricity & more"],
    ["🤖", "Auto-Purchase Scheduler",   "Set it once, never run out of data again"],
    ["👥", "Earn via Referrals",         "Get ₦200 for every friend you bring in"],
  ];

  const featureRows = features.map(([icon, title, sub]) => `
    <tr>
      <td style="padding:11px 0;border-bottom:1px solid rgba(240,165,0,0.07);">
        <table cellpadding="0" cellspacing="0"><tr>
          <td style="width:44px;vertical-align:middle;">
            <div style="width:38px;height:38px;background:rgba(240,165,0,0.1);border:1px solid rgba(240,165,0,0.2);border-radius:10px;text-align:center;line-height:38px;font-size:1.1rem;">${icon}</div>
          </td>
          <td style="padding-left:14px;vertical-align:middle;">
            <div style="font-size:0.88rem;font-weight:700;color:#e2e8f0;">${title}</div>
            <div style="font-size:0.78rem;color:#6B7394;margin-top:2px;">${sub}</div>
          </td>
        </tr></table>
      </td>
    </tr>`).join("");

  await resend.emails.send({
    from: FROM,
    to,
    subject: `🎉 Welcome to DataSmart, ${firstName}!`,
    html: wrap(`
      ${header("Account Created")}
      <tr><td style="padding:40px;">
        <div style="text-align:center;margin-bottom:24px;">
          <div style="font-size:3rem;">🎉</div>
          <h1 style="margin:8px 0 6px;font-size:1.5rem;color:#fff;font-weight:800;">Welcome, ${firstName}!</h1>
          <p style="margin:0;color:#6B7394;font-size:0.92rem;line-height:1.7;">
            Your DataSmart account is live. Buy cheap data, airtime, pay bills and more — instantly, 24/7.
          </p>
        </div>

        <table width="100%" cellpadding="0" cellspacing="0" style="margin-bottom:32px;">
          ${featureRows}
        </table>

        <div style="background:rgba(240,165,0,0.06);border:1px solid rgba(240,165,0,0.15);border-radius:14px;padding:20px;margin-bottom:28px;">
          <div style="font-size:0.75rem;font-weight:700;text-transform:uppercase;letter-spacing:0.1em;color:#6B7394;margin-bottom:12px;">Your welcome bonus</div>
          <div style="font-size:1.6rem;font-weight:900;color:#F0A500;">₦100 <span style="font-size:0.85rem;color:#6B7394;font-weight:400;">credited to your wallet</span></div>
          <div style="font-size:0.8rem;color:#6B7394;margin-top:4px;">Use it on your first data or airtime purchase</div>
        </div>

        <div style="text-align:center;margin-bottom:28px;">
          <a href="${SITE}/login"
            style="display:inline-block;background:linear-gradient(135deg,#F0A500,#FFD166);color:#000;font-weight:800;font-size:0.95rem;text-decoration:none;padding:15px 40px;border-radius:12px;letter-spacing:0.02em;">
            Go to My Dashboard →
          </a>
        </div>

        <p style="margin:0;color:#6B7394;font-size:0.78rem;text-align:center;line-height:1.7;">
          If you did not create this account, please ignore this email or
          <a href="mailto:${SUPPORT}" style="color:#F0A500;text-decoration:none;">contact support</a>.
        </p>
      </td></tr>
      ${footer()}
    `),
  });
}


// ═══════════════════════════════════════════════════════════
// 2. WALLET FUNDED EMAIL  —  sent when wallet is credited
// ═══════════════════════════════════════════════════════════
export async function sendWalletFundedEmail({
  to,
  firstName,
  amount,         // raw amount sent by payer
  settleAmount,   // actual amount credited (after fees)
  fees,
  reference,
  newBalance,
}) {
  const date = fmtDate();

  await resend.emails.send({
    from: FROM,
    to,
    subject: `✅ Wallet Funded — ${naira(settleAmount)} credited to your DataSmart account`,
    html: wrap(`
      ${header("Wallet Funded")}
      <tr><td style="padding:40px;">

        <!-- Success banner -->
        <div style="text-align:center;margin-bottom:28px;">
          <div style="display:inline-flex;align-items:center;justify-content:center;width:64px;height:64px;background:rgba(34,197,94,0.12);border:2px solid rgba(34,197,94,0.25);border-radius:50%;font-size:2rem;margin-bottom:16px;">✅</div>
          <h1 style="margin:0 0 6px;font-size:1.4rem;color:#fff;font-weight:800;">Wallet Credited</h1>
          <p style="margin:0;color:#6B7394;font-size:0.9rem;">Hi ${firstName}, your DataSmart wallet has been funded.</p>
        </div>

        <!-- Amount highlight -->
        <div style="background:rgba(34,197,94,0.07);border:1px solid rgba(34,197,94,0.2);border-radius:16px;padding:28px;text-align:center;margin-bottom:28px;">
          <div style="font-size:0.75rem;font-weight:700;text-transform:uppercase;letter-spacing:0.12em;color:#6B7394;margin-bottom:8px;">Amount Credited</div>
          <div style="font-size:2.6rem;font-weight:900;color:#22C55E;letter-spacing:-0.02em;">${naira(settleAmount)}</div>
          <div style="font-size:0.82rem;color:#6B7394;margin-top:6px;">Available in your wallet instantly</div>
        </div>

        <!-- Transaction breakdown -->
        <div style="background:#0D1120;border:1px solid rgba(255,255,255,0.07);border-radius:14px;overflow:hidden;margin-bottom:24px;">
          <div style="padding:14px 20px;border-bottom:1px solid rgba(255,255,255,0.05);font-size:0.75rem;font-weight:700;text-transform:uppercase;letter-spacing:0.1em;color:#6B7394;">Transaction Details</div>
          ${[
            ["Amount Deposited",    naira(amount),       "#e2e8f0"],
            ["Processing Fee",      `−${naira(fees)}`,   "#EF4444"],
            ["Amount Credited",     naira(settleAmount), "#22C55E"],
            ["New Wallet Balance",  naira(newBalance),   "#F0A500"],
            ["Transaction Ref",     reference,           "#6B7394"],
            ["Date & Time",         date,                "#6B7394"],
          ].map(([label, value, color]) => `
            <div style="display:flex;justify-content:space-between;align-items:center;padding:13px 20px;border-bottom:1px solid rgba(255,255,255,0.04);">
              <span style="font-size:0.85rem;color:#6B7394;">${label}</span>
              <span style="font-size:0.88rem;font-weight:700;color:${color};">${value}</span>
            </div>`).join("")}
        </div>

        <!-- New balance box -->
        <div style="background:rgba(240,165,0,0.06);border:1px solid rgba(240,165,0,0.15);border-radius:14px;padding:20px;display:flex;justify-content:space-between;align-items:center;margin-bottom:28px;">
          <div>
            <div style="font-size:0.75rem;font-weight:700;text-transform:uppercase;letter-spacing:0.1em;color:#6B7394;margin-bottom:4px;">Wallet Balance</div>
            <div style="font-size:1.7rem;font-weight:900;color:#F0A500;">${naira(newBalance)}</div>
          </div>
          <a href="${SITE}/app" style="display:inline-block;background:linear-gradient(135deg,#F0A500,#FFD166);color:#000;font-weight:800;font-size:0.85rem;text-decoration:none;padding:12px 24px;border-radius:10px;">
            Buy Now →
          </a>
        </div>

        <!-- Not you? -->
        <div style="background:rgba(239,68,68,0.06);border:1px solid rgba(239,68,68,0.15);border-radius:10px;padding:14px 18px;margin-bottom:8px;">
          <p style="margin:0;color:#EF4444;font-size:0.82rem;line-height:1.65;">
            🔒 <strong>Not you?</strong> If you didn't fund your DataSmart wallet, contact us immediately at
            <a href="mailto:${SUPPORT}" style="color:#EF4444;font-weight:700;">${SUPPORT}</a>
          </p>
        </div>

      </td></tr>
      ${footer()}
    `),
  });
}


// ═══════════════════════════════════════════════════════════
// 3. PASSWORD RESET OTP
// ═══════════════════════════════════════════════════════════
export async function sendOtpEmail({ to, firstName, otp }) {
  await resend.emails.send({
    from: FROM,
    to,
    subject: "Your DataSmart Password Reset OTP",
    html: wrap(`
      ${header("Password Reset")}
      <tr><td style="padding:40px;text-align:center;">
        <div style="font-size:2.5rem;margin-bottom:16px;">🔐</div>
        <h1 style="margin:0 0 8px;font-size:1.35rem;color:#fff;font-weight:800;">Reset Your Password</h1>
        <p style="margin:0 0 28px;color:#6B7394;font-size:0.9rem;line-height:1.7;">
          Hi ${firstName}, use the OTP below to reset your DataSmart password.<br/>
          It expires in <strong style="color:#F0A500;">10 minutes</strong>.
        </p>
        <div style="background:rgba(240,165,0,0.08);border:2px dashed rgba(240,165,0,0.3);border-radius:16px;padding:28px;margin-bottom:28px;display:inline-block;width:100%;box-sizing:border-box;">
          <div style="font-size:2.8rem;font-weight:900;letter-spacing:0.4em;color:#F0A500;font-family:'Courier New',monospace;">${otp}</div>
          <div style="font-size:0.73rem;color:#6B7394;margin-top:8px;letter-spacing:0.08em;text-transform:uppercase;">One-Time Password</div>
        </div>
        <div style="background:rgba(255,77,109,0.08);border:1px solid rgba(255,77,109,0.2);border-radius:10px;padding:14px 18px;margin-bottom:24px;text-align:left;">
          <p style="margin:0;color:#FF4D6D;font-size:0.82rem;line-height:1.65;">
            ⚠️ <strong>Never share this OTP with anyone.</strong> DataSmart will never ask for your OTP.
          </p>
        </div>
        <p style="margin:0;color:#6B7394;font-size:0.78rem;line-height:1.7;">
          If you did not request a password reset, your account is safe — just ignore this email.
        </p>
      </td></tr>
      ${footer()}
    `),
  });
}


// ═══════════════════════════════════════════════════════════
// 4. RESELLER APPLICATION EMAILS
//    — Owner notification + Applicant confirmation
// ═══════════════════════════════════════════════════════════

const PLAN_LABELS = {
  starter:    "Starter Portal — ₦5,000/month",
  whitelabel: "White-Label Pro — ₦12,000/month",
  enterprise: "Enterprise API — Custom pricing",
  unsure:     "Not sure yet — needs advice",
};

const EXP_LABELS = {
  none:   "Brand new — just starting",
  lt6:    "Less than 6 months",
  "6-12": "6 to 12 months",
  "1-3":  "1 to 3 years",
  "3plus":"3+ years (experienced)",
};

export async function sendResellerOwnerEmail(data) {
  const planLabel = PLAN_LABELS[data.plan]  || data.plan;
  const expLabel  = EXP_LABELS[data.experience] || data.experience || "Not specified";
  const date      = fmtDate(data.submitted_at);
  const waPhone   = data.phone.replace(/\D/g, "").replace(/^0/, "234");
  const waText    = encodeURIComponent(
    `Hi ${data.fullname.split(" ")[0]}! I'm from DataSmart, reaching out about your VTU business application for "${data.business}". Are you available to discuss?`
  );

  await resend.emails.send({
    from: FROM,
    to:   process.env.OWNER_EMAIL || 'aafolabi391@gmail.com',
    subject: `🔥 New VTU Business Application — ${data.business}`,
    html: `<!DOCTYPE html>
<html lang="en">
<head><meta charset="UTF-8"/></head>
<body style="margin:0;padding:0;background:#f4f4f8;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;">
  <table width="100%" cellpadding="0" cellspacing="0" style="background:#f4f4f8;padding:32px 16px;">
  <tr><td align="center">
    <table width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;background:#fff;border-radius:16px;overflow:hidden;box-shadow:0 4px 20px rgba(0,0,0,.1);">
      <tr><td style="background:linear-gradient(135deg,#FF5B2E,#FF2E7E);padding:32px;text-align:center;">
        <h1 style="margin:0;font-size:1.6rem;font-weight:900;color:#fff;">⚡ New VTU Application</h1>
        <p style="margin:8px 0 0;color:rgba(255,255,255,.8);font-size:0.88rem;">Someone wants to own a VTU business on DataSmart</p>
      </td></tr>
      <tr><td style="padding:32px;">
        ${data.plan === "enterprise" ? `<div style="background:rgba(255,91,46,.08);border:1px solid rgba(255,91,46,.2);border-radius:10px;padding:12px 16px;color:#FF5B2E;font-size:0.85rem;font-weight:700;margin-bottom:20px;">🔥 HIGH PRIORITY — Enterprise plan interest</div>` : ""}

        <div style="font-size:0.7rem;font-weight:700;text-transform:uppercase;letter-spacing:1.5px;color:#9ca3af;margin-bottom:12px;">Applicant Details</div>
        <table width="100%" cellpadding="0" cellspacing="0" style="border-collapse:separate;border-spacing:10px;">
          <tr>
            <td style="background:#f9f9fb;border-radius:10px;padding:14px 16px;width:50%;">
              <div style="font-size:0.7rem;color:#9ca3af;font-weight:700;text-transform:uppercase;letter-spacing:.8px;margin-bottom:4px;">Full Name</div>
              <div style="font-size:0.95rem;font-weight:700;color:#111;">${data.fullname}</div>
            </td>
            <td style="background:#f9f9fb;border-radius:10px;padding:14px 16px;width:50%;">
              <div style="font-size:0.7rem;color:#9ca3af;font-weight:700;text-transform:uppercase;letter-spacing:.8px;margin-bottom:4px;">Email</div>
              <div style="font-size:0.95rem;font-weight:700;"><a href="mailto:${data.email}" style="color:#FF5B2E;text-decoration:none;">${data.email}</a></div>
            </td>
          </tr>
          <tr>
            <td style="background:#f9f9fb;border-radius:10px;padding:14px 16px;">
              <div style="font-size:0.7rem;color:#9ca3af;font-weight:700;text-transform:uppercase;letter-spacing:.8px;margin-bottom:4px;">WhatsApp</div>
              <div style="font-size:0.95rem;font-weight:700;"><a href="https://wa.me/${waPhone}" style="color:#25D366;text-decoration:none;">📱 ${data.phone}</a></div>
            </td>
            <td style="background:#f9f9fb;border-radius:10px;padding:14px 16px;">
              <div style="font-size:0.7rem;color:#9ca3af;font-weight:700;text-transform:uppercase;letter-spacing:.8px;margin-bottom:4px;">Business Name</div>
              <div style="font-size:0.95rem;font-weight:700;color:#111;">${data.business}</div>
            </td>
          </tr>
          ${data.domain ? `
          <tr>
            <td style="background:#f9f9fb;border-radius:10px;padding:14px 16px;">
              <div style="font-size:0.7rem;color:#9ca3af;font-weight:700;text-transform:uppercase;letter-spacing:.8px;margin-bottom:4px;">Preferred Domain</div>
              <div style="font-size:0.95rem;font-weight:700;color:#111;">${data.domain}</div>
            </td>
            <td style="background:#f9f9fb;border-radius:10px;padding:14px 16px;">
              <div style="font-size:0.7rem;color:#9ca3af;font-weight:700;text-transform:uppercase;letter-spacing:.8px;margin-bottom:4px;">Experience</div>
              <div style="font-size:0.95rem;font-weight:700;color:#111;">${expLabel}</div>
            </td>
          </tr>` : `
          <tr>
            <td colspan="2" style="background:#f9f9fb;border-radius:10px;padding:14px 16px;">
              <div style="font-size:0.7rem;color:#9ca3af;font-weight:700;text-transform:uppercase;letter-spacing:.8px;margin-bottom:4px;">VTU Experience</div>
              <div style="font-size:0.95rem;font-weight:700;color:#111;">${expLabel}</div>
            </td>
          </tr>`}
        </table>

        <div style="margin-top:24px;margin-bottom:8px;font-size:0.7rem;font-weight:700;text-transform:uppercase;letter-spacing:1.5px;color:#9ca3af;">Plan Selected</div>
        <div style="display:inline-block;padding:8px 18px;background:rgba(255,91,46,.1);color:#FF5B2E;border-radius:100px;font-weight:700;font-size:0.9rem;">${planLabel}</div>

        ${data.message ? `
        <div style="margin-top:24px;margin-bottom:8px;font-size:0.7rem;font-weight:700;text-transform:uppercase;letter-spacing:1.5px;color:#9ca3af;">Their Message</div>
        <div style="background:#f9f9fb;border-left:3px solid #FF5B2E;border-radius:0 10px 10px 0;padding:16px;color:#374151;font-size:0.88rem;line-height:1.7;">"${data.message}"</div>` : ""}

        <div style="margin-top:28px;">
          <a href="https://wa.me/${waPhone}?text=${waText}"
            style="display:inline-block;background:#25D366;color:#fff;font-weight:800;font-size:0.95rem;text-decoration:none;padding:14px 28px;border-radius:12px;margin-right:10px;">
            💬 WhatsApp ${data.fullname.split(" ")[0]}
          </a>
          <a href="mailto:${data.email}"
            style="display:inline-block;background:#f9f9fb;border:1px solid #e5e7eb;color:#374151;font-weight:700;font-size:0.88rem;text-decoration:none;padding:14px 24px;border-radius:12px;">
            ✉️ Email
          </a>
        </div>
      </td></tr>
      <tr><td style="padding:18px 32px;border-top:1px solid #f0f0f0;text-align:center;font-size:0.72rem;color:#9ca3af;">
        Received: ${date} · datasmart.com.ng/reseller · DataSmart Lead System
      </td></tr>
    </table>
  </td></tr>
  </table>
</body>
</html>`,
  });
}


export async function sendResellerApplicantEmail(data) {
  const planLabel = PLAN_LABELS[data.plan] || data.plan;
  const waText    = encodeURIComponent(
    `Hi, I just applied for the DataSmart white-label VTU business. My name is ${data.fullname}.`
  );
  const waNumber  = process.env.BUSINESS_WHATSAPP || "2348080891605";


  await resend.emails.send({
    from: FROM,
    to:   data.email,
    subject: `✅ Application received — ${data.business}`,
    html: wrap(`
      ${header("VTU Business Application")}
      <tr><td style="background:linear-gradient(135deg,#1a0e0a,#111);padding:32px;text-align:center;border-bottom:1px solid rgba(255,255,255,.04);">
        <div style="font-size:3rem;margin-bottom:12px;">🎉</div>
        <h2 style="margin:0 0 6px;color:#fff;font-size:1.4rem;font-weight:800;">Application Received!</h2>
        <p style="margin:0;color:rgba(255,255,255,.55);font-size:0.88rem;">Our team will reach out within 24 hours.</p>
      </td></tr>
      <tr><td style="padding:36px;">
        <p style="margin:0 0 16px;color:#d1d5db;font-size:0.93rem;line-height:1.7;">
          Hi <strong style="color:#fff;">${data.fullname.split(" ")[0]}</strong>,<br/>
          Thank you for applying to launch <strong style="color:#F0A500;">${data.business}</strong> on DataSmart's infrastructure. We're excited to help you build your VTU business.
        </p>

        <!-- Summary -->
        <div style="background:rgba(240,165,0,0.05);border:1px solid rgba(240,165,0,0.15);border-radius:12px;padding:20px;margin:20px 0;">
          ${[
            ["Business Name",     data.business],
            ["Plan Selected",     planLabel],
            ...(data.domain ? [["Preferred Domain", data.domain]] : []),
            ["WhatsApp Contact",  data.phone],
          ].map(([l, v]) => `
            <div style="display:flex;justify-content:space-between;padding:7px 0;border-bottom:1px solid rgba(240,165,0,0.1);font-size:0.88rem;">
              <span style="color:#6B7394;">${l}</span>
              <span style="font-weight:700;color:#e2e8f0;">${v}</span>
            </div>`).join("")}
        </div>

        <!-- Steps -->
        <div style="background:#0D1120;border:1px solid rgba(255,255,255,.07);border-radius:12px;padding:22px;margin:20px 0;">
          <div style="font-size:0.78rem;font-weight:700;text-transform:uppercase;letter-spacing:0.1em;color:#6B7394;margin-bottom:16px;">⚡ What happens next</div>
          ${[
            ["1", "We review your application",          "Usually within a few hours during business hours"],
            ["2", "We contact you on WhatsApp",           `To ${data.phone} — we'll confirm details and answer questions`],
            ["3", "Your platform goes live (48 hours)",  "After payment: website, admin panel and WhatsApp bot ready"],
            ["4", "You start earning",                    "Fund your wallet, set your prices, invite your first customers"],
          ].map(([n, title, sub]) => `
            <div style="display:flex;gap:14px;align-items:flex-start;margin-bottom:14px;">
              <div style="min-width:28px;height:28px;background:#FF5B2E;border-radius:8px;display:flex;align-items:center;justify-content:center;font-size:0.8rem;font-weight:900;color:#fff;margin-top:2px;">${n}</div>
              <div>
                <div style="font-size:0.88rem;font-weight:700;color:#e2e8f0;">${title}</div>
                <div style="font-size:0.8rem;color:#6B7394;margin-top:2px;">${sub}</div>
              </div>
            </div>`).join("")}
        </div>

        <div style="text-align:center;margin-top:24px;">
          <a href="https://wa.me/${waNumber}?text=${waText}"
            style="display:inline-block;background:linear-gradient(135deg,#F0A500,#FFD166);color:#000;font-weight:800;font-size:0.92rem;text-decoration:none;padding:14px 32px;border-radius:12px;">
            💬 WhatsApp Our Team
          </a>
        </div>
      </td></tr>
      ${footer()}
    `),
  });
}


//updated version
// ═══════════════════════════════════════════════════════════
// RESELLER EMAILS
// ═══════════════════════════════════════════════════════════

export async function sendResellerWelcomeEmail({ to, ownerName, businessName }) {
  try {
    await resend.emails.send({
      from: FROM,
      to,
      subject: `Welcome to DataSmart Reseller — ${businessName}`,
      html: wrap(`
        ${header("Welcome, Reseller!")}
        <tr><td style="padding:40px;">
          <p style="color:#e2e8f0;font-size:0.95rem;margin:0 0 16px;">Hi ${ownerName},</p>
          <p style="color:#94a3b8;font-size:0.88rem;line-height:1.7;margin:0 0 20px;">
            Your DataSmart reseller account for <strong style="color:#F0A500;">${businessName}</strong> has been created successfully.<br/>
            Your account is currently <strong>pending admin approval</strong>. You'll receive another email once it's activated.
          </p>
          <p style="color:#94a3b8;font-size:0.88rem;line-height:1.7;margin:0 0 20px;">
            While you wait, log in to your dashboard to:<br/>
            • View your virtual account number for wallet funding<br/>
            • See your API credentials<br/>
            • Set your pricing markup rules
          </p>
          <div style="text-align:center;margin-top:28px;">
            <a href="${process.env.FRONTEND_URL}/reseller/dashboard" style="display:inline-block;background:#F0A500;color:#0a0f1e;padding:14px 32px;border-radius:10px;font-weight:700;font-size:0.9rem;text-decoration:none;">Go to Dashboard →</a>
          </div>
        </td></tr>
      `),
    });
  } catch (e) { console.error("[RESELLER WELCOME EMAIL]", e.message); }
}

export async function sendResellerOtpEmail({ to, ownerName, otp }) {
  try {
    await resend.emails.send({
      from: FROM,
      to,
      subject: "Your DataSmart Reseller Password Reset OTP",
      html: wrap(`
        ${header("Reset Password")}
        <tr><td style="padding:40px;text-align:center;">
          <div style="font-size:2.2rem;margin-bottom:14px;">🔐</div>
          <h1 style="margin:0 0 8px;font-size:1.2rem;color:#fff;font-weight:800;">Reset Your Password</h1>
          <p style="margin:0 0 24px;color:#94a3b8;font-size:0.88rem;line-height:1.7;">
            Hi ${ownerName}, use this OTP to reset your reseller dashboard password.<br/>
            It expires in <strong style="color:#F0A500;">10 minutes</strong>.
          </p>
          <div style="background:rgba(240,165,0,0.08);border:2px dashed rgba(240,165,0,0.3);border-radius:16px;padding:24px;margin-bottom:24px;">
            <div style="font-size:2.4rem;font-weight:900;letter-spacing:0.4em;color:#F0A500;font-family:'Courier New',monospace;">${otp}</div>
          </div>
          <p style="color:#94a3b8;font-size:0.8rem;">If you didn't request this, ignore this email.</p>
        </td></tr>
      `),
    });
  } catch (e) { console.error("[RESELLER OTP EMAIL]", e.message); }
}

export async function sendResellerWalletFundedEmail({ to, ownerName, businessName, amount, settleAmount, fee, reference, newBalance }) {
  try {
    await resend.emails.send({
      from: FROM,
      to,
      subject: `✅ Wallet Funded — ${naira(settleAmount)} added to ${businessName}`,
      html: wrap(`
        ${header("Wallet Funded")}
        <tr><td style="padding:40px;">
          <p style="color:#e2e8f0;font-size:0.95rem;margin:0 0 16px;">Hi ${ownerName},</p>
          <p style="color:#94a3b8;font-size:0.88rem;margin:0 0 24px;">Your reseller wallet has been credited.</p>
          <table width="100%" cellpadding="0" cellspacing="0" style="background:rgba(240,165,0,0.06);border:1px solid rgba(240,165,0,0.15);border-radius:12px;overflow:hidden;">
            ${[
              ["Amount Paid", naira(amount)],
              ["Platform Fee", naira(fee)],
              ["Amount Credited", naira(settleAmount)],
              ["New Balance", naira(newBalance)],
              ["Reference", reference],
            ].map(([k,v]) => `
              <tr>
                <td style="padding:12px 18px;color:#94a3b8;font-size:0.85rem;border-bottom:1px solid rgba(240,165,0,0.08);">${k}</td>
                <td style="padding:12px 18px;color:#e2e8f0;font-weight:700;font-size:0.85rem;text-align:right;border-bottom:1px solid rgba(240,165,0,0.08);">${v}</td>
              </tr>
            `).join("")}
          </table>
          <div style="text-align:center;margin-top:28px;">
            <a href="${process.env.FRONTEND_URL}/reseller/dashboard" style="display:inline-block;background:#F0A500;color:#0a0f1e;padding:12px 28px;border-radius:10px;font-weight:700;font-size:0.88rem;text-decoration:none;">View Dashboard →</a>
          </div>
        </td></tr>
      `),
    });
  } catch (e) { console.error("[RESELLER WALLET EMAIL]", e.message); }
}

// ═══════════════════════════════════════════════════════════
// SECURITY & TRUST SYSTEM — login alerts, password changes,
// suspicious transactions. See services/securityService.js for the
// logic that decides WHEN these fire.
// ═══════════════════════════════════════════════════════════

const dangerBox = (text) => `
  <div style="background:rgba(239,68,68,0.06);border:1px solid rgba(239,68,68,0.15);border-radius:10px;padding:14px 18px;margin-top:8px;">
    <p style="margin:0;color:#EF4444;font-size:0.82rem;line-height:1.65;">
      🔒 <strong>Wasn't you?</strong> ${text}
      <a href="mailto:${SUPPORT}" style="color:#EF4444;font-weight:700;">${SUPPORT}</a> immediately.
    </p>
  </div>`;

// ── New device login alert ──────────────────────────────────
export async function sendNewDeviceLoginEmail({ to, firstName, ip, userAgent }) {
  try {
    await resend.emails.send({
      from: FROM,
      to,
      subject: "🔐 New login to your DataSmart account",
      html: wrap(`
        ${header("Security Alert")}
        <tr><td style="padding:40px;">
          <div style="text-align:center;margin-bottom:24px;">
            <div style="font-size:2.4rem;">🔐</div>
            <h1 style="margin:8px 0 6px;font-size:1.35rem;color:#fff;font-weight:800;">New device login</h1>
            <p style="margin:0;color:#6B7394;font-size:0.9rem;">Hi ${firstName}, we noticed a login from a device we haven't seen before.</p>
          </div>
          <div style="background:#0D1120;border:1px solid rgba(255,255,255,0.07);border-radius:14px;overflow:hidden;margin-bottom:20px;">
            ${[["Time", fmtDate()], ["IP Address", ip], ["Device", userAgent]].map(([label, value]) => `
              <div style="display:flex;justify-content:space-between;align-items:center;padding:13px 20px;border-bottom:1px solid rgba(255,255,255,0.04);">
                <span style="font-size:0.85rem;color:#6B7394;">${label}</span>
                <span style="font-size:0.82rem;font-weight:700;color:#e2e8f0;text-align:right;max-width:60%;">${value}</span>
              </div>`).join("")}
          </div>
          ${dangerBox("If this wasn't you, change your password right away and contact")}
        </td></tr>
        ${footer()}
      `),
    });
  } catch (e) { console.error("[NEW DEVICE EMAIL]", e.message); }
}

// ── Multiple failed logins / suspicious login activity ─────
export async function sendSuspiciousLoginEmail({ to, firstName, failedAttempts, windowMinutes }) {
  try {
    await resend.emails.send({
      from: FROM,
      to,
      subject: "⚠️ Multiple failed login attempts on your account",
      html: wrap(`
        ${header("Security Alert")}
        <tr><td style="padding:40px;">
          <div style="text-align:center;margin-bottom:24px;">
            <div style="font-size:2.4rem;">⚠️</div>
            <h1 style="margin:8px 0 6px;font-size:1.35rem;color:#fff;font-weight:800;">Suspicious login activity</h1>
            <p style="margin:0;color:#6B7394;font-size:0.9rem;line-height:1.65;">
              Hi ${firstName}, we detected <strong style="color:#e2e8f0;">${failedAttempts} failed login attempts</strong>
              on your account in the last ${windowMinutes} minutes.
            </p>
          </div>
          ${dangerBox("If this wasn't you, consider resetting your password and contact")}
        </td></tr>
        ${footer()}
      `),
    });
  } catch (e) { console.error("[SUSPICIOUS LOGIN EMAIL]", e.message); }
}

// ── Password changed ────────────────────────────────────────
export async function sendPasswordChangedEmail({ to, firstName }) {
  try {
    await resend.emails.send({
      from: FROM,
      to,
      subject: "🔑 Your DataSmart password was changed",
      html: wrap(`
        ${header("Security Alert")}
        <tr><td style="padding:40px;">
          <div style="text-align:center;margin-bottom:24px;">
            <div style="font-size:2.4rem;">🔑</div>
            <h1 style="margin:8px 0 6px;font-size:1.35rem;color:#fff;font-weight:800;">Password changed</h1>
            <p style="margin:0;color:#6B7394;font-size:0.9rem;">Hi ${firstName}, your DataSmart account password was just changed on ${fmtDate()}.</p>
          </div>
          ${dangerBox("If you didn't make this change, contact")}
        </td></tr>
        ${footer()}
      `),
    });
  } catch (e) { console.error("[PASSWORD CHANGED EMAIL]", e.message); }
}

// ── Suspicious transaction (large amount or rapid succession) ──
export async function sendSuspiciousTransactionEmail({ to, firstName, amount, serviceType, reason }) {
  const isRapid = reason === "rapid_succession";
  try {
    await resend.emails.send({
      from: FROM,
      to,
      subject: isRapid ? "⚠️ Unusual transaction activity on your account" : "⚠️ Large transaction on your account",
      html: wrap(`
        ${header("Security Alert")}
        <tr><td style="padding:40px;">
          <div style="text-align:center;margin-bottom:24px;">
            <div style="font-size:2.4rem;">⚠️</div>
            <h1 style="margin:8px 0 6px;font-size:1.35rem;color:#fff;font-weight:800;">
              ${isRapid ? "Unusual transaction pattern" : "Large transaction alert"}
            </h1>
            <p style="margin:0;color:#6B7394;font-size:0.9rem;line-height:1.65;">
              Hi ${firstName}, ${isRapid
                ? "we noticed several transactions on your account in quick succession."
                : `we noticed a transaction of <strong style="color:#e2e8f0;">${naira(amount)}</strong> (${serviceType}) on your account.`}
            </p>
          </div>
          ${dangerBox("If this wasn't you, secure your account and contact")}
        </td></tr>
        ${footer()}
      `),
    });
  } catch (e) { console.error("[SUSPICIOUS TRANSACTION EMAIL]", e.message); }
}

// ═══════════════════════════════════════════════════════════
// RECEIPT & INVOICE SYSTEM — emails the PDF receipt generated by
// services/receiptService.js as an attachment.
// ═══════════════════════════════════════════════════════════
export async function sendInlomaxTopupFailedEmail({ to, sourceReference, userEmail, amount, reason, raw }) {
  try {
    await resend.emails.send({
      from: FROM,
      to,
      subject: `\uD83D\uDEA8 Inlomax topup failed \u2014 ${naira(amount)} not forwarded`,
      html: wrap(`
        ${header("Admin Alert")}
        <tr><td style="padding:40px;">
          <div style="text-align:center;margin-bottom:24px;">
            <div style="font-size:2.4rem;">\uD83D\uDEA8</div>
            <h1 style="margin:8px 0 6px;font-size:1.35rem;color:#fff;font-weight:800;">
              Inlomax auto-topup failed
            </h1>
            <p style="margin:0;color:#6B7394;font-size:0.9rem;line-height:1.65;">
              A deposit was credited to a user's wallet, but the automatic forward
              to your Inlomax funding account did not succeed. Inlomax balance was
              NOT topped up for this deposit \u2014 you may need to fund it manually.
            </p>
          </div>
          <table width="100%" style="border-collapse:collapse;margin-top:12px;">
            <tr><td style="padding:8px 0;color:#6B7394;font-size:0.85rem;">Deposit reference</td><td style="padding:8px 0;color:#e2e8f0;font-size:0.85rem;text-align:right;">${sourceReference}</td></tr>
            <tr><td style="padding:8px 0;color:#6B7394;font-size:0.85rem;">User</td><td style="padding:8px 0;color:#e2e8f0;font-size:0.85rem;text-align:right;">${userEmail}</td></tr>
            <tr><td style="padding:8px 0;color:#6B7394;font-size:0.85rem;">Amount</td><td style="padding:8px 0;color:#e2e8f0;font-size:0.85rem;text-align:right;">${naira(amount)}</td></tr>
            <tr><td style="padding:8px 0;color:#6B7394;font-size:0.85rem;">Reason</td><td style="padding:8px 0;color:#e2e8f0;font-size:0.85rem;text-align:right;">${reason || "Unknown"}</td></tr>
          </table>
          ${raw ? `<pre style="margin-top:16px;padding:12px;background:#1a1d2e;border-radius:8px;color:#8b93b8;font-size:0.75rem;overflow-x:auto;">${JSON.stringify(raw, null, 2).slice(0, 1500)}</pre>` : ""}
        </td></tr>
        ${footer()}
      `),
    });
  } catch (e) { console.error("[INLOMAX TOPUP FAILED EMAIL]", e.message); }
}

export async function sendReceiptEmail({ to, firstName, purchase, pdfBuffer }) {
  try {
    await resend.emails.send({
      from: FROM,
      to,
      subject: `🧾 Receipt — ${naira(purchase.amount || 0)} ${purchase.serviceType} purchase`,
      html: wrap(`
        ${header("Payment Receipt")}
        <tr><td style="padding:40px;">
          <div style="text-align:center;margin-bottom:28px;">
            <div style="display:inline-flex;align-items:center;justify-content:center;width:64px;height:64px;background:rgba(34,197,94,0.12);border:2px solid rgba(34,197,94,0.25);border-radius:50%;font-size:2rem;margin-bottom:16px;">🧾</div>
            <h1 style="margin:0 0 6px;font-size:1.4rem;color:#fff;font-weight:800;">Payment Successful</h1>
            <p style="margin:0;color:#6B7394;font-size:0.9rem;">Hi ${firstName}, your receipt is attached as a PDF.</p>
          </div>
          <div style="background:#0D1120;border:1px solid rgba(255,255,255,0.07);border-radius:14px;overflow:hidden;margin-bottom:8px;">
            ${[
              ["Service", purchase.serviceType],
              ["Amount", naira(purchase.amount || 0)],
              ["Reference", purchase.reference],
              ["Date & Time", fmtDate(purchase.createdAt)],
            ].map(([label, value]) => `
              <div style="display:flex;justify-content:space-between;align-items:center;padding:13px 20px;border-bottom:1px solid rgba(255,255,255,0.04);">
                <span style="font-size:0.85rem;color:#6B7394;">${label}</span>
                <span style="font-size:0.85rem;font-weight:700;color:#e2e8f0;">${value}</span>
              </div>`).join("")}
          </div>
        </td></tr>
        ${footer()}
      `),
      attachments: [
        {
          filename: `DataSmart-Receipt-${purchase.reference}.pdf`,
          content: pdfBuffer,
        },
      ],
    });
  } catch (e) { console.error("[RECEIPT EMAIL]", e.message); }
}

export async function sendInlomaxLowBalanceEmail({ to, funds, amount }) {
  try {
    await resend.emails.send({
      from: FROM,
      to,
      subject: `🔴 Inlomax balance too low — fund needed`,
      html: wrap(`
        ${header("Admin Alert")}
        <tr><td style="padding:40px;">
          <div style="text-align:center;margin-bottom:24px;">
            <div style="font-size:2.4rem;">🔴</div>
            <h1 style="margin:8px 0 6px;font-size:1.35rem;color:#fff;font-weight:800;">
              Inlomax balance too low for a purchase
            </h1>
            <p style="margin:0;color:#6B7394;font-size:0.9rem;line-height:1.65;">
              A user tried to purchase airtime/data but Inlomax funds were
              insufficient. The purchase was blocked BEFORE debiting the
              user's wallet, and they saw a friendly "temporarily unavailable"
              message — not a raw error. Please fund Inlomax when you can.
            </p>
          </div>
          <table width="100%" style="border-collapse:collapse;margin-top:12px;">
            <tr><td style="padding:8px 0;color:#6B7394;font-size:0.85rem;">Inlomax funds</td><td style="padding:8px 0;color:#e2e8f0;font-size:0.85rem;text-align:right;">${naira(funds)}</td></tr>
            <tr><td style="padding:8px 0;color:#6B7394;font-size:0.85rem;">Attempted amount</td><td style="padding:8px 0;color:#e2e8f0;font-size:0.85rem;text-align:right;">${naira(amount)}</td></tr>
          </table>
          <p style="margin-top:16px;color:#6B7394;font-size:0.78rem;">Further low-balance alerts are limited to one every 10 minutes to avoid spamming your inbox.</p>
        </td></tr>
        ${footer()}
      `),
    });
  } catch (e) { console.error("[INLOMAX LOW BALANCE EMAIL]", e.message); }
}

export async function sendInlomaxBalanceCheckFailedEmail({ to, raw }) {
  try {
    await resend.emails.send({
      from: FROM,
      to,
      subject: `⚠️ Inlomax balance check failed`,
      html: wrap(`
        ${header("Admin Alert")}
        <tr><td style="padding:40px;">
          <div style="text-align:center;margin-bottom:24px;">
            <div style="font-size:2.4rem;">⚠️</div>
            <h1 style="margin:8px 0 6px;font-size:1.35rem;color:#fff;font-weight:800;">
              Couldn't check Inlomax balance
            </h1>
            <p style="margin:0;color:#6B7394;font-size:0.9rem;line-height:1.65;">
              The pre-purchase balance check to Inlomax failed (network error
              or bad response). Purchases are proceeding normally without this
              safety check for now — individual purchases will still fail
              and refund correctly if Inlomax truly can't fulfil them.
            </p>
          </div>
          <pre style="margin-top:16px;padding:12px;background:#1a1d2e;border-radius:8px;color:#8b93b8;font-size:0.75rem;overflow-x:auto;">${JSON.stringify(raw, null, 2).slice(0, 1500)}</pre>
        </td></tr>
        ${footer()}
      `),
    });
  } catch (e) { console.error("[INLOMAX BALANCE CHECK FAILED EMAIL]", e.message); }
}



export async function sendPinLockedEmail({ to, firstName }) {
  try {
    if (!to) return;

    await resend.emails.send({
      from: FROM,
      to,
      subject: "🔒 Your DataSmart transaction PIN is locked",
      html: wrap(`
        ${header("Security Alert")}
        <tr><td style="padding:40px;text-align:center;">
          <div style="font-size:2.5rem;margin-bottom:16px;">🔒</div>
          <h1 style="margin:0 0 8px;font-size:1.35rem;color:#fff;font-weight:800;">Transaction PIN Locked</h1>
          <p style="margin:0 0 24px;color:#6B7394;font-size:0.9rem;line-height:1.7;">
            Hi ${firstName || ""}, your DataSmart transaction PIN was entered incorrectly
            3 times in a row, so we've locked it to protect your wallet.
          </p>
          <div style="background:rgba(255,77,109,0.08);border:1px solid rgba(255,77,109,0.2);border-radius:10px;padding:16px 18px;margin-bottom:24px;text-align:left;">
            <p style="margin:0;color:#FF4D6D;font-size:0.85rem;line-height:1.7;">
              If this wasn't you, someone may be trying to access your account —
              consider also changing your password.
            </p>
          </div>
          <p style="margin:0 0 8px;color:#e2e8f0;font-size:0.9rem;line-height:1.7;">
            To unlock it: open the DataSmart app, go to <strong>Profile &gt; Reset PIN</strong>,
            and confirm your email with the code we send you before choosing a new PIN.
          </p>
          <p style="margin:16px 0 0;color:#6B7394;font-size:0.78rem;line-height:1.7;">
            Your PIN will stay locked until you complete that step — it will not unlock on its own.
          </p>
        </td></tr>
        ${footer()}
      `),
    });
  } catch (e) { console.error("[PIN LOCKED EMAIL]", e.message); }
}

export async function sendPinResetOtpEmail({ to, firstName, otp }) {
  try {
    await resend.emails.send({
      from: FROM,
      to,
      subject: "Your DataSmart PIN Reset Code",
      html: wrap(`
        ${header("PIN Reset")}
        <tr><td style="padding:40px;text-align:center;">
          <div style="font-size:2.5rem;margin-bottom:16px;">🔐</div>
          <h1 style="margin:0 0 8px;font-size:1.35rem;color:#fff;font-weight:800;">Reset Your Transaction PIN</h1>
          <p style="margin:0 0 28px;color:#6B7394;font-size:0.9rem;line-height:1.7;">
            Hi ${firstName || ""}, use the code below to confirm it's you and set a new PIN.<br/>
            It expires in <strong style="color:#F0A500;">10 minutes</strong>.
          </p>
          <div style="background:rgba(240,165,0,0.08);border:2px dashed rgba(240,165,0,0.3);border-radius:16px;padding:28px;margin-bottom:28px;display:inline-block;width:100%;box-sizing:border-box;">
            <div style="font-size:2.8rem;font-weight:900;letter-spacing:0.4em;color:#F0A500;font-family:'Courier New',monospace;">${otp}</div>
            <div style="font-size:0.73rem;color:#6B7394;margin-top:8px;letter-spacing:0.08em;text-transform:uppercase;">One-Time Code</div>
          </div>
          <div style="background:rgba(255,77,109,0.08);border:1px solid rgba(255,77,109,0.2);border-radius:10px;padding:14px 18px;margin-bottom:24px;text-align:left;">
            <p style="margin:0;color:#FF4D6D;font-size:0.82rem;line-height:1.65;">
              ⚠️ <strong>Never share this code with anyone.</strong> DataSmart will never ask for it.
            </p>
          </div>
          <p style="margin:0;color:#6B7394;font-size:0.78rem;line-height:1.7;">
            If you did not request a PIN reset, ignore this email and consider changing your password.
          </p>
        </td></tr>
        ${footer()}
      `),
    });
  } catch (e) { console.error("[PIN RESET OTP EMAIL]", e.message); }
}

export async function sendPinResetSuccessEmail({ to, firstName }) {
  try {
    await resend.emails.send({
      from: FROM,
      to,
      subject: "✅ Your DataSmart transaction PIN has been reset",
      html: wrap(`
        ${header("PIN Reset")}
        <tr><td style="padding:40px;text-align:center;">
          <div style="font-size:2.5rem;margin-bottom:16px;">✅</div>
          <h1 style="margin:0 0 8px;font-size:1.35rem;color:#fff;font-weight:800;">PIN Reset Successful</h1>
          <p style="margin:0;color:#6B7394;font-size:0.9rem;line-height:1.7;">
            Hi ${firstName || ""}, your transaction PIN was just reset and unlocked.
            You can now use your new PIN to make purchases.
          </p>
          <div style="background:rgba(255,77,109,0.08);border:1px solid rgba(255,77,109,0.2);border-radius:10px;padding:14px 18px;margin-top:24px;text-align:left;">
            <p style="margin:0;color:#FF4D6D;font-size:0.82rem;line-height:1.65;">
              If you didn't make this change, contact support immediately.
            </p>
          </div>
        </td></tr>
        ${footer()}
      `),
    });
  } catch (e) { console.error("[PIN RESET SUCCESS EMAIL]", e.message); }
}

// ═══════════════════════════════════════════════════════════
// 5. SUPPORT QUICK MESSAGE  —  sent when a user submits the
//    "Send a Quick Message" box on the mobile Support screen
// ═══════════════════════════════════════════════════════════

const SUPPORT_ALERT_EMAIL = process.env.SUPPORT_ALERT_EMAIL || "olaniyisulaimon221@gmail.com";

export async function sendSupportMessageEmail({ message, userEmail, userName, userPhone }) {
  const date = fmtDate();

  await resend.emails.send({
    from: FROM,
    to: SUPPORT_ALERT_EMAIL,
    replyTo: userEmail || undefined,
    subject: `📩 New Support Message${userName ? ` from ${userName}` : ""}`,
    html: `<!DOCTYPE html>
<html lang="en">
<head><meta charset="UTF-8"/></head>
<body style="margin:0;padding:0;background:#f4f4f8;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;">
  <table width="100%" cellpadding="0" cellspacing="0" style="background:#f4f4f8;padding:32px 16px;">
  <tr><td align="center">
    <table width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;background:#fff;border-radius:16px;overflow:hidden;box-shadow:0 4px 20px rgba(0,0,0,.1);">
      <tr><td style="background:linear-gradient(135deg,#F0A500,#FFD166);padding:28px 32px;text-align:center;">
        <h1 style="margin:0;font-size:1.4rem;font-weight:900;color:#000;">📩 Support Message</h1>
        <p style="margin:6px 0 0;color:rgba(0,0,0,.6);font-size:0.85rem;font-weight:600;">Submitted via the DataSmart mobile app</p>
      </td></tr>
      <tr><td style="padding:28px 32px;">

        <div style="font-size:0.7rem;font-weight:700;text-transform:uppercase;letter-spacing:1.5px;color:#9ca3af;margin-bottom:10px;">From</div>
        <table width="100%" cellpadding="0" cellspacing="0" style="border-collapse:separate;border-spacing:10px 0;margin-bottom:20px;">
          <tr>
            <td style="background:#f9f9fb;border-radius:10px;padding:14px 16px;">
              <div style="font-size:0.7rem;color:#9ca3af;font-weight:700;text-transform:uppercase;letter-spacing:.8px;margin-bottom:4px;">Email</div>
              <div style="font-size:0.92rem;font-weight:700;color:#111;">${userEmail || "Not signed in / not provided"}</div>
            </td>
            <td style="background:#f9f9fb;border-radius:10px;padding:14px 16px;">
              <div style="font-size:0.7rem;color:#9ca3af;font-weight:700;text-transform:uppercase;letter-spacing:.8px;margin-bottom:4px;">Phone</div>
              <div style="font-size:0.92rem;font-weight:700;color:#111;">${userPhone || "Not provided"}</div>
            </td>
          </tr>
        </table>

        <div style="font-size:0.7rem;font-weight:700;text-transform:uppercase;letter-spacing:1.5px;color:#9ca3af;margin-bottom:8px;">Message</div>
        <div style="background:#f9f9fb;border-left:3px solid #F0A500;border-radius:0 10px 10px 0;padding:16px;color:#374151;font-size:0.92rem;line-height:1.7;white-space:pre-wrap;">${message}</div>

        <div style="margin-top:20px;font-size:0.78rem;color:#9ca3af;">Received: ${date}</div>

        ${userEmail ? `
        <div style="margin-top:24px;">
          <a href="mailto:${userEmail}"
            style="display:inline-block;background:linear-gradient(135deg,#F0A500,#FFD166);color:#000;font-weight:800;font-size:0.9rem;text-decoration:none;padding:12px 24px;border-radius:10px;">
            ✉️ Reply to ${userEmail}
          </a>
        </div>` : ""}
      </td></tr>
    </table>
  </td></tr>
  </table>
</body>
</html>`,
  });
}
