/**
 * services/email/EmailService.js
 *
 * Provider routing:
 *   Resend  → security-critical emails (OTP, PIN, login alerts, password)
 *   Brevo   → transactional & marketing (receipts, wallet, welcome, promos)
 *
 * Controllers call EmailService methods only.
 * They never know which provider is used.
 */

import { sendViaResend } from "./providers/resendProvider.js";
import { sendViaBrevo  } from "./providers/brevoProvider.js";
import { header, footer, wrap, naira, fmtDate } from "../emailService.js";

const SITE    = process.env.FRONTEND_URL  || "https://paystar.com.ng";
const SUPPORT = process.env.SUPPORT_EMAIL || "support@paystar.com.ng";

// ── Internal helpers ─────────────────────────────────────────────────

async function sendSecure(opts) {
  try {
    await sendViaResend(opts);
  } catch (err) {
    console.error(`[EMAIL] Resend failed for ${opts.to}:`, err.message);
    throw err;
  }
}

async function sendTransactional(opts) {
  try {
    await sendViaBrevo(opts);
  } catch (err) {
    console.error(`[EMAIL] Brevo failed for ${opts.to}:`, err.message);
    // Fallback to Resend if Brevo fails
    try {
      console.log(`[EMAIL] Falling back to Resend for ${opts.to}`);
      await sendViaResend(opts);
    } catch (fallbackErr) {
      console.error(`[EMAIL] Resend fallback also failed for ${opts.to}:`, fallbackErr.message);
    }
  }
}

// ════════════════════════════════════════════════════════════
// SECURITY EMAILS → Resend
// ════════════════════════════════════════════════════════════

export async function sendOTP({ to, firstName, otp }) {
  await sendSecure({
    to, subject: "Your PayStar Password Reset OTP",
    html: wrap(`
      ${header("Password Reset")}
      <tr><td style="padding:40px;text-align:center;">
        <div style="font-size:2.5rem;margin-bottom:16px;">🔐</div>
        <h1 style="margin:0 0 8px;font-size:1.35rem;color:#fff;font-weight:800;">Reset Your Password</h1>
        <p style="margin:0 0 28px;color:#6B7394;font-size:0.9rem;line-height:1.7;">
          Hi ${firstName}, use the OTP below to reset your PayStar password.<br/>
          It expires in <strong style="color:#F0A500;">10 minutes</strong>.
        </p>
        <div style="background:rgba(240,165,0,0.08);border:2px dashed rgba(240,165,0,0.3);border-radius:16px;padding:28px;margin-bottom:28px;">
          <div style="font-size:2.8rem;font-weight:900;letter-spacing:0.4em;color:#F0A500;font-family:'Courier New',monospace;">${otp}</div>
          <div style="font-size:0.73rem;color:#6B7394;margin-top:8px;text-transform:uppercase;">One-Time Password</div>
        </div>
        <div style="background:rgba(255,77,109,0.08);border:1px solid rgba(255,77,109,0.2);border-radius:10px;padding:14px 18px;margin-bottom:24px;text-align:left;">
          <p style="margin:0;color:#FF4D6D;font-size:0.82rem;line-height:1.65;">
            ⚠️ <strong>Never share this OTP.</strong> PayStar will never ask for it.
          </p>
        </div>
      </td></tr>
      ${footer()}
    `),
  });
}

export async function sendPasswordReset({ to, firstName, otp }) {
  return sendOTP({ to, firstName, otp });
}

export async function sendLoginAlert({ to, firstName, ip, userAgent }) {
  await sendSecure({
    to, subject: "🔐 New login to your PayStar account",
    html: wrap(`
      ${header("Security Alert")}
      <tr><td style="padding:40px;">
        <div style="text-align:center;margin-bottom:24px;">
          <div style="font-size:2.4rem;">🔐</div>
          <h1 style="margin:8px 0 6px;font-size:1.35rem;color:#fff;font-weight:800;">New device login</h1>
          <p style="margin:0;color:#6B7394;font-size:0.9rem;">Hi ${firstName}, we noticed a login from a new device.</p>
        </div>
        <div style="background:#0D1120;border:1px solid rgba(255,255,255,0.07);border-radius:14px;overflow:hidden;margin-bottom:20px;">
          ${[["Time", fmtDate()], ["IP Address", ip], ["Device", userAgent]].map(([l, v]) => `
            <div style="display:flex;justify-content:space-between;padding:13px 20px;border-bottom:1px solid rgba(255,255,255,0.04);">
              <span style="font-size:0.85rem;color:#6B7394;">${l}</span>
              <span style="font-size:0.82rem;font-weight:700;color:#e2e8f0;">${v}</span>
            </div>`).join("")}
        </div>
        <div style="background:rgba(239,68,68,0.06);border:1px solid rgba(239,68,68,0.15);border-radius:10px;padding:14px 18px;">
          <p style="margin:0;color:#EF4444;font-size:0.82rem;line-height:1.65;">
            🔒 <strong>Not you?</strong> Change your password immediately and contact
            <a href="mailto:${SUPPORT}" style="color:#EF4444;">${SUPPORT}</a>
          </p>
        </div>
      </td></tr>
      ${footer()}
    `),
  });
}

export async function sendPinLocked({ to, firstName }) {
  await sendSecure({
    to, subject: "🔒 Your PayStar transaction PIN is locked",
    html: wrap(`
      ${header("Security Alert")}
      <tr><td style="padding:40px;text-align:center;">
        <div style="font-size:2.5rem;margin-bottom:16px;">🔒</div>
        <h1 style="margin:0 0 8px;font-size:1.35rem;color:#fff;font-weight:800;">Transaction PIN Locked</h1>
        <p style="margin:0 0 24px;color:#6B7394;font-size:0.9rem;line-height:1.7;">
          Hi ${firstName}, your PIN was entered incorrectly 3 times and has been locked.
        </p>
        <p style="margin:0;color:#e2e8f0;font-size:0.9rem;line-height:1.7;">
          Go to <strong>Profile → Reset PIN</strong> to unlock it via email verification.
        </p>
      </td></tr>
      ${footer()}
    `),
  });
}

export async function sendPinResetOtp({ to, firstName, otp }) {
  await sendSecure({
    to, subject: "Your PayStar PIN Reset Code",
    html: wrap(`
      ${header("PIN Reset")}
      <tr><td style="padding:40px;text-align:center;">
        <div style="font-size:2.5rem;margin-bottom:16px;">🔐</div>
        <h1 style="margin:0 0 8px;font-size:1.35rem;color:#fff;font-weight:800;">Reset Your Transaction PIN</h1>
        <p style="margin:0 0 28px;color:#6B7394;font-size:0.9rem;line-height:1.7;">
          Hi ${firstName}, use this code to set a new PIN. Expires in <strong style="color:#F0A500;">10 minutes</strong>.
        </p>
        <div style="background:rgba(240,165,0,0.08);border:2px dashed rgba(240,165,0,0.3);border-radius:16px;padding:28px;margin-bottom:28px;">
          <div style="font-size:2.8rem;font-weight:900;letter-spacing:0.4em;color:#F0A500;font-family:'Courier New',monospace;">${otp}</div>
        </div>
        <p style="margin:0;color:#FF4D6D;font-size:0.82rem;">⚠️ Never share this code. PayStar will never ask for it.</p>
      </td></tr>
      ${footer()}
    `),
  });
}

export async function sendPinResetSuccess({ to, firstName }) {
  await sendSecure({
    to, subject: "✅ Your PayStar transaction PIN has been reset",
    html: wrap(`
      ${header("PIN Reset")}
      <tr><td style="padding:40px;text-align:center;">
        <div style="font-size:2.5rem;margin-bottom:16px;">✅</div>
        <h1 style="margin:0 0 8px;font-size:1.35rem;color:#fff;font-weight:800;">PIN Reset Successful</h1>
        <p style="margin:0;color:#6B7394;font-size:0.9rem;line-height:1.7;">
          Hi ${firstName}, your transaction PIN was reset successfully. You can now use your new PIN.
        </p>
      </td></tr>
      ${footer()}
    `),
  });
}

export async function sendPasswordChanged({ to, firstName }) {
  await sendSecure({
    to, subject: "🔑 Your PayStar password was changed",
    html: wrap(`
      ${header("Security Alert")}
      <tr><td style="padding:40px;text-align:center;">
        <div style="font-size:2.4rem;">🔑</div>
        <h1 style="margin:8px 0 6px;font-size:1.35rem;color:#fff;font-weight:800;">Password Changed</h1>
        <p style="margin:0 0 16px;color:#6B7394;font-size:0.9rem;">
          Hi ${firstName}, your password was changed on ${fmtDate()}.
        </p>
        <div style="background:rgba(239,68,68,0.06);border:1px solid rgba(239,68,68,0.15);border-radius:10px;padding:14px 18px;">
          <p style="margin:0;color:#EF4444;font-size:0.82rem;">
            🔒 <strong>Not you?</strong> Contact <a href="mailto:${SUPPORT}" style="color:#EF4444;">${SUPPORT}</a> immediately.
          </p>
        </div>
      </td></tr>
      ${footer()}
    `),
  });
}

// ════════════════════════════════════════════════════════════
// TRANSACTIONAL EMAILS → Brevo (with Resend fallback)
// ════════════════════════════════════════════════════════════

export async function sendWelcomeEmail({ to, firstName }) {
  await sendTransactional({
    to, subject: `🎉 Welcome to PayStar, ${firstName}!`,
    html: wrap(`
      ${header("Account Created")}
      <tr><td style="padding:40px;">
        <div style="text-align:center;margin-bottom:24px;">
          <div style="font-size:3rem;">🎉</div>
          <h1 style="margin:8px 0 6px;font-size:1.5rem;color:#fff;font-weight:800;">Welcome, ${firstName}!</h1>
          <p style="margin:0;color:#6B7394;font-size:0.92rem;line-height:1.7;">
            Your PayStar account is live. Buy cheap data, airtime, pay bills and more — instantly, 24/7.
          </p>
        </div>
        <div style="text-align:center;margin:28px 0;">
          <a href="${SITE}/app"
            style="display:inline-block;background:linear-gradient(135deg,#F0A500,#FFD166);color:#000;font-weight:800;font-size:0.95rem;text-decoration:none;padding:15px 40px;border-radius:12px;">
            Go to My Dashboard →
          </a>
        </div>
        <p style="margin:0;color:#6B7394;font-size:0.78rem;text-align:center;line-height:1.7;">
          If you did not create this account, contact
          <a href="mailto:${SUPPORT}" style="color:#F0A500;">${SUPPORT}</a>
        </p>
      </td></tr>
      ${footer()}
    `),
  });
}

export async function sendWalletFunded({ to, firstName, amount, settleAmount, fees, reference, newBalance }) {
  await sendTransactional({
    to, subject: `✅ Wallet Funded — ${naira(settleAmount)} credited to your PayStar account`,
    html: wrap(`
      ${header("Wallet Funded")}
      <tr><td style="padding:40px;">
        <div style="text-align:center;margin-bottom:28px;">
          <div style="font-size:2rem;margin-bottom:16px;">✅</div>
          <h1 style="margin:0 0 6px;font-size:1.4rem;color:#fff;font-weight:800;">Wallet Credited</h1>
          <p style="margin:0;color:#6B7394;font-size:0.9rem;">Hi ${firstName}, your PayStar wallet has been funded.</p>
        </div>
        <div style="background:rgba(34,197,94,0.07);border:1px solid rgba(34,197,94,0.2);border-radius:16px;padding:28px;text-align:center;margin-bottom:28px;">
          <div style="font-size:0.75rem;font-weight:700;text-transform:uppercase;letter-spacing:0.12em;color:#6B7394;margin-bottom:8px;">Amount Credited</div>
          <div style="font-size:2.6rem;font-weight:900;color:#22C55E;">${naira(settleAmount)}</div>
        </div>
        <div style="background:#0D1120;border:1px solid rgba(255,255,255,0.07);border-radius:14px;overflow:hidden;margin-bottom:24px;">
          ${[
            ["Amount Deposited",   naira(amount),       "#e2e8f0"],
            ["Processing Fee",     `−${naira(fees)}`,   "#EF4444"],
            ["Amount Credited",    naira(settleAmount), "#22C55E"],
            ["New Wallet Balance", naira(newBalance),   "#F0A500"],
            ["Reference",          reference,           "#6B7394"],
            ["Date & Time",        fmtDate(),           "#6B7394"],
          ].map(([l, v, c]) => `
            <div style="display:flex;justify-content:space-between;padding:13px 20px;border-bottom:1px solid rgba(255,255,255,0.04);">
              <span style="font-size:0.85rem;color:#6B7394;">${l}</span>
              <span style="font-size:0.88rem;font-weight:700;color:${c};">${v}</span>
            </div>`).join("")}
        </div>
        <div style="text-align:center;">
          <a href="${SITE}/app" style="display:inline-block;background:linear-gradient(135deg,#F0A500,#FFD166);color:#000;font-weight:800;font-size:0.85rem;text-decoration:none;padding:12px 24px;border-radius:10px;">
            Buy Now →
          </a>
        </div>
      </td></tr>
      ${footer()}
    `),
  });
}

export async function sendTransactionReceipt({ to, firstName, purchase, pdfBuffer }) {
  const attachments = pdfBuffer ? [{
    filename: `PayStar-Receipt-${purchase.reference}.pdf`,
    content:  pdfBuffer,
  }] : [];

  await sendTransactional({
    to,
    subject: `🧾 Receipt — ${naira(purchase.amount || 0)} ${purchase.serviceType} purchase`,
    html: wrap(`
      ${header("Payment Receipt")}
      <tr><td style="padding:40px;">
        <div style="text-align:center;margin-bottom:28px;">
          <div style="font-size:2rem;margin-bottom:16px;">🧾</div>
          <h1 style="margin:0 0 6px;font-size:1.4rem;color:#fff;font-weight:800;">Payment Successful</h1>
          <p style="margin:0;color:#6B7394;font-size:0.9rem;">Hi ${firstName}, here's your receipt.</p>
        </div>
        <div style="background:#0D1120;border:1px solid rgba(255,255,255,0.07);border-radius:14px;overflow:hidden;margin-bottom:8px;">
          ${[
            ["Service",    purchase.serviceType],
            ["Amount",     naira(purchase.amount || 0)],
            ["Reference",  purchase.reference],
            ["Date & Time",fmtDate(purchase.createdAt)],
          ].map(([l, v]) => `
            <div style="display:flex;justify-content:space-between;padding:13px 20px;border-bottom:1px solid rgba(255,255,255,0.04);">
              <span style="font-size:0.85rem;color:#6B7394;">${l}</span>
              <span style="font-size:0.85rem;font-weight:700;color:#e2e8f0;">${v}</span>
            </div>`).join("")}
        </div>
      </td></tr>
      ${footer()}
    `),
    attachments,
  });
}

export async function sendMarketingEmail({ to, subject, html }) {
  await sendTransactional({ to, subject, html });
}

// ════════════════════════════════════════════════════════════
// DEFAULT EXPORT — single object for easy import
// ════════════════════════════════════════════════════════════
const EmailService = {
  sendOTP,
  sendPasswordReset,
  sendLoginAlert,
  sendPinLocked,
  sendPinResetOtp,
  sendPinResetSuccess,
  sendPasswordChanged,
  sendWelcomeEmail,
  sendWalletFunded,
  sendTransactionReceipt,
  sendMarketingEmail,
};

export default EmailService;
