// ═══════════════════════════════════════════════════════════
// PayStar — Reseller Wallet Webhook (Payvessel)
//
// Flow:
//  1. Reseller transfers money to their virtual account
//  2. Payvessel sends a webhook to /api/reseller/webhook/fund
//  3. We verify HMAC-SHA512 signature + IP whitelist
//  4. We find the reseller by their virtual account number OR email
//  5. Idempotency: reject duplicate references
//  6. Atomic $inc to credit wallet
//  7. Save funding record for audit
//  8. Send email notification
//  9. Always respond 200 to Payvessel (even on internal errors)
//     so Payvessel doesn't retry indefinitely
// ═══════════════════════════════════════════════════════════

import crypto                  from "crypto";
import ResellerAccount         from "../models/ResellerAccount.js";
import ResellerWalletFunding   from "../models/ResellerWalletFunding.js";
import { sendResellerWalletFundedEmail } from "../services/emailService.js";

// Payvessel sends from these IPs — reject anything else
const ALLOWED_IPS = ["3.255.23.38", "162.246.254.36"];

// ── Signature verification ───────────────────────────────────
function verifyPayvesselSignature(rawBody, incomingSig, secret) {
  if (!secret || !incomingSig) return true; // skip if not configured (dev mode)
  const expected = crypto
    .createHmac("sha512", secret)
    .update(rawBody)
    .digest("hex");
  try {
    return crypto.timingSafeEqual(Buffer.from(incomingSig, "hex"), Buffer.from(expected, "hex"));
  } catch { return false; }
}

// ── Fee calculation (matches main app logic) ─────────────────
function calcSettle(amount) {
  const fee = amount > 3000 ? 50 : 25;
  return { settleAmount: amount - fee, fee };
}

export const resellerWalletFundWebhook = async (req, res) => {
  // Always ack immediately — Payvessel retries if it doesn't get 200
  // We process asynchronously to avoid timeout
  res.status(200).json({ message: "received" });

  try {
    const rawBody = Buffer.isBuffer(req.body)
      ? req.body
      : Buffer.from(JSON.stringify(req.body));
    const payload = JSON.parse(rawBody.toString());

    const secret    = process.env.PAYVSSEL_SECRETKEY || process.env.PAYVESSEL_SECRET_KEY || "";
    const incomingSig = req.header("HTTP_PAYVESSEL_HTTP_SIGNATURE") || req.header("x-payvessel-signature") || "";

    // ── IP check ─────────────────────────────────────────────
    const clientIp = (req.headers["x-forwarded-for"] || req.connection?.remoteAddress || req.ip || "")
      .split(",")[0].trim().replace(/^::ffff:/, "");

    if (process.env.NODE_ENV === "production" && !ALLOWED_IPS.includes(clientIp)) {
      console.warn("[RESELLER WEBHOOK] Blocked IP:", clientIp);
      return;
    }

    // ── Signature check ───────────────────────────────────────
    if (!verifyPayvesselSignature(rawBody, incomingSig, secret)) {
      console.warn("[RESELLER WEBHOOK] Invalid HMAC from IP:", clientIp);
      return;
    }

    // ── Payload validation ────────────────────────────────────
    const amount    = Number(payload?.order?.amount);
    const reference = payload?.transaction?.reference;
    const email     = payload?.customer?.email;

    if (!amount || !reference || !email) {
      console.warn("[RESELLER WEBHOOK] Incomplete payload:", JSON.stringify(payload));
      return;
    }

    // ── Idempotency — reject already-processed references ─────
    const alreadyDone = await ResellerWalletFunding.findOne({ transactionReference: reference });
    if (alreadyDone) {
      console.log("[RESELLER WEBHOOK] Duplicate ref ignored:", reference);
      return;
    }

    // ── Find reseller by email (virtual accounts are per-email) ─
    const reseller = await ResellerAccount.findOne({ email: email.toLowerCase() });
    if (!reseller) {
      console.warn("[RESELLER WEBHOOK] No reseller for email:", email);
      return;
    }

    // ── Calculate settlement amount ───────────────────────────
    const { settleAmount, fee } = calcSettle(amount);

    // ── Atomic wallet credit ──────────────────────────────────
    await ResellerAccount.updateOne(
      { _id: reseller._id },
      { $inc: { walletBalance: settleAmount }, $set: { lastFundingRef: reference } }
    );

    // ── Save audit record ─────────────────────────────────────
    await ResellerWalletFunding.create({
      reseller:             reseller._id,
      transactionReference: reference,
      amountPaid:           amount,
      amountCredited:       settleAmount,
      fees:                 fee,
      channel:              "virtual_account",
      paidAt:               new Date(payload?.transaction?.created_at || Date.now()),
    });

    console.log(`[RESELLER WALLET] ₦${settleAmount} credited to ${reseller.businessName} (ref: ${reference})`);

    // ── Email notification ────────────────────────────────────
    sendResellerWalletFundedEmail({
      to:           reseller.email,
      ownerName:    reseller.ownerName,
      businessName: reseller.businessName,
      amount,
      settleAmount,
      fee,
      reference,
      newBalance:   reseller.walletBalance + settleAmount,
    }).catch(e => console.error("[WALLET EMAIL]", e.message));

  } catch (err) {
    // Log but don't re-throw — we already sent 200 to Payvessel
    console.error("[RESELLER WEBHOOK ERROR]", err.message, err.stack);
    if (err.code === 11000) {
      console.log("[RESELLER WEBHOOK] Duplicate key ignored (race condition)");
    }
  }
};
