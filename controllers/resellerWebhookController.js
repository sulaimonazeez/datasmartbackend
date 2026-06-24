// ═══════════════════════════════════════════════════════════
// PayStar — Reseller Wallet Webhook (Payvessel)
//
// Flow:
//  1. Reseller transfers money to their virtual account
//  2. Payvessel sends a webhook to /api/reseller/webhook/fund
//  3. We verify HMAC-SHA512 signature + IP whitelist (FAIL CLOSED in prod
//     if the secret isn't configured — previously this silently skipped
//     verification, which is the wrong default)
//  4. We find the reseller by their virtual account number FIRST, email
//     only as a fallback (account number is the actual 1:1 key Payvessel
//     uses; matching by email first meant a changed/mismatched email
//     could silently swallow a real bank transfer)
//  5. Idempotency: the funding ledger row is created BEFORE the wallet
//     is credited, using its unique index on transactionReference as the
//     real dedup gate. Previously the credit happened first — a crash
//     between the credit and the ledger write would let a Payvessel
//     retry double-credit the wallet, because the next idempotency check
//     would find no ledger row and assume this was a brand new payment.
//  6. Atomic $inc to credit wallet, only after step 5 succeeds
//  7. Send email notification
//  8. Always respond 200 to Payvessel (even on internal errors) so
//     Payvessel doesn't retry indefinitely
// ═══════════════════════════════════════════════════════════

import crypto                  from "crypto";
import ResellerAccount         from "../models/ResellerAccount.js";
import ResellerWalletFunding   from "../models/ResellerWalletFunding.js";
import { sendResellerWalletFundedEmail } from "../services/emailService.js";

// Payvessel sends from these IPs — reject anything else
const ALLOWED_IPS = ["3.255.23.38", "162.246.254.36"];

// ── Signature verification ───────────────────────────────────
// FAILS CLOSED in production: no secret configured = reject, not skip.
// The old behavior ("skip if not configured — dev mode") meant an
// accidental missing env var in production silently turned this into an
// unauthenticated wallet-credit endpoint.
function verifyPayvesselSignature(rawBody, incomingSig, secret) {
  if (!secret) {
    if (process.env.NODE_ENV === "production") return false;
    return true; // dev/test only
  }
  if (!incomingSig) return false;
  const expected = crypto.createHmac("sha512", secret).update(rawBody).digest("hex");
  try {
    return crypto.timingSafeEqual(Buffer.from(incomingSig, "hex"), Buffer.from(expected, "hex"));
  } catch {
    return false;
  }
}

// ── Fee calculation (matches main app logic) ─────────────────
function calcSettle(amount) {
  const fee = amount > 3000 ? 50 : 25;
  return { settleAmount: amount - fee, fee };
}

export const resellerWalletFundWebhook = async (req, res) => {
  // Always ack immediately — Payvessel retries if it doesn't get 200.
  // We process asynchronously to avoid timeout.
  res.status(200).json({ message: "received" });

  try {
    const rawBody = Buffer.isBuffer(req.body) ? req.body : Buffer.from(JSON.stringify(req.body));
    const payload = JSON.parse(rawBody.toString());

    const secret = process.env.PAYVSSEL_SECRETKEY || process.env.PAYVESSEL_SECRET_KEY || "";
    const incomingSig = req.header("HTTP_PAYVESSEL_HTTP_SIGNATURE") || req.header("x-payvessel-signature") || "";

    if (!secret && process.env.NODE_ENV === "production") {
      console.error("[RESELLER WEBHOOK] PAYVESSEL secret not configured in production — rejecting all webhooks until fixed.");
      return;
    }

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
    const amount       = Number(payload?.order?.amount);
    const reference     = payload?.transaction?.reference;
    const email         = payload?.customer?.email;
    const accountNumber = payload?.order?.accountNumber || payload?.account?.accountNumber || null;

    if (!amount || !reference || (!email && !accountNumber)) {
      console.warn("[RESELLER WEBHOOK] Incomplete payload:", JSON.stringify(payload));
      return;
    }

    // ── Find reseller: account number first (the real 1:1 key), ───────
    // email only as a fallback. Matching by email first risked silently
    // failing to credit a real transfer if the registered email ever
    // drifted from what Payvessel has on file for that virtual account.
    let reseller = null;
    if (accountNumber) {
      reseller = await ResellerAccount.findOne({ "virtualAccount.accountNumber": accountNumber });
    }
    if (!reseller && email) {
      reseller = await ResellerAccount.findOne({ email: email.toLowerCase() });
      if (reseller) {
        console.warn(`[RESELLER WEBHOOK] Matched by email fallback (no/unmatched accountNumber) for ref ${reference} — investigate account-number drift.`);
      }
    }
    if (!reseller) {
      console.warn("[RESELLER WEBHOOK] No reseller matched for accountNumber/email:", accountNumber, email);
      return;
    }

    // ── Calculate settlement amount ───────────────────────────
    const { settleAmount, fee } = calcSettle(amount);

    // ── Idempotency ledger FIRST — this is the real dedup gate ────────
    // If this reference was already processed, the unique index on
    // transactionReference throws E11000 here, BEFORE any wallet credit
    // happens. That ordering is the fix: previously the credit ran
    // first, so a crash between the credit and this write could let a
    // legitimate Payvessel retry double-credit the wallet.
    let fundingRecord;
    try {
      fundingRecord = await ResellerWalletFunding.create({
        reseller:             reseller._id,
        transactionReference: reference,
        amountPaid:           amount,
        amountCredited:       settleAmount,
        fees:                 fee,
        channel:              "virtual_account",
        paidAt:               new Date(payload?.transaction?.created_at || Date.now()),
      });
    } catch (err) {
      if (err.code === 11000) {
        console.log("[RESELLER WEBHOOK] Duplicate ref ignored (already processed):", reference);
        return;
      }
      throw err;
    }

    // ── Atomic wallet credit — only after the ledger write succeeded ──
    const updated = await ResellerAccount.findOneAndUpdate(
      { _id: reseller._id },
      { $inc: { walletBalance: settleAmount }, $set: { lastFundingRef: reference } },
      { new: true }
    );

    console.log(`[RESELLER WALLET] \u20a6${settleAmount} credited to ${reseller.businessName} (ref: ${reference}). New balance: \u20a6${updated?.walletBalance}`);

    // ── Email notification ────────────────────────────────────
    sendResellerWalletFundedEmail({
      to:           reseller.email,
      ownerName:    reseller.ownerName,
      businessName: reseller.businessName,
      amount,
      settleAmount,
      fee,
      reference,
      newBalance:   updated?.walletBalance,
    }).catch((e) => console.error("[WALLET EMAIL]", e.message));

  } catch (err) {
    // Log but don't re-throw — we already sent 200 to Payvessel.
    console.error("[RESELLER WEBHOOK ERROR]", err.message, err.stack);
  }
};
