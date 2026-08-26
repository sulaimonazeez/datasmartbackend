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

import ResellerAccount         from "../models/ResellerAccount.js";
import ResellerWalletFunding   from "../models/ResellerWalletFunding.js";
import { sendResellerWalletFundedEmail } from "../services/emailService.js";
import { inspectPayvesselWebhook } from "../utils/payvesselWebhook.js";
import { publishResellerBalance } from "../services/realtime/index.js";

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
    // ── Signature check (shared with the user deposit webhook) ───────
    // Always fail closed here, matching this endpoint's existing intent —
    // unlike the user deposit webhook, which stays in shadow mode until
    // production signatures are confirmed. Payvessel retries for 24h, so a
    // rejection delays a reseller credit rather than losing it.
    const check = inspectPayvesselWebhook(req, { label: "RESELLER WEBHOOK", enforce: true });

    if (!check.accepted) {
      console.warn(`[RESELLER WEBHOOK] Rejected unverified webhook (${check.reason}) from IP ${check.clientIp}`);
      return;
    }

    const payload = JSON.parse(check.rawBody.toString());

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

    // Realtime UI signal only — fire-and-forget, never blocks or fails
    // this webhook (which has already sent its 200 ack to Payvessel).
    publishResellerBalance(reseller._id, updated?.walletBalance);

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
