// services/payvesselTransferService.js
//
// Forwards a portion of an incoming wallet deposit to your own Inlomax
// funding bank account, via Payvessel's "Initiate Transfer" endpoint.
//
// This exists so that every naira you actually keep from a user's deposit
// (settle_amount, after your fee) also lands in the account that funds
// your Inlomax balance — keeping Inlomax topped up automatically instead
// of you doing it by hand.
//
// Design choices, and why:
//
//  - Idempotency is keyed off the INBOUND deposit reference, not a
//    randomly generated one. `InlomaxTopup.source_reference` has a unique
//    index, so if the Payvessel webhook is ever retried/duplicated for the
//    same deposit, we can never fire two outbound transfers for it — the
//    duplicate write throws E11000 and we treat that as "already handled".
//  - The OUTBOUND transfer reference sent to Payvessel is separate and
//    also unique (their docs require this), derived deterministically
//    from the source reference so it's reproducible/debuggable.
//  - This function deliberately never throws in a way that could affect
//    the caller's webhook response — callers should treat this as
//    fire-and-forget. Errors are logged, persisted to InlomaxTopup with
//    status "failed", and an alert email is sent. A human then decides
//    whether to retry manually via the Payvessel dashboard or re-run.
//  - We do NOT auto-retry transfers here. An automatic retry against a
//    payment rail without human review is exactly the kind of thing that
//    causes double-spends when the first attempt actually succeeded but
//    the response was lost (timeout, network blip). Silence + alert is
//    safer than silent retry.

import axios from "axios";
import crypto from "crypto";
import InlomaxTopup from "../models/InlomaxTopup.js";
import { sendInlomaxTopupFailedEmail } from "./emailService.js";

const PAYVSSEL_APIKEY    = () => process.env.PAYVSSEL_APIKEY    || process.env.PAYVESSEL_API_KEY;
const PAYVSSEL_SECRETKEY = () => process.env.PAYVSSEL_SECRETKEY || process.env.PAYVESSEL_SECRET_KEY;

const INLOMAX_BANK_ACCOUNT = () => process.env.INLOMAX_BANK_ACCOUNT;
const INLOMAX_BANK_CODE    = () => process.env.INLOMAX_BANK_CODE;
const INLOMAX_ACCOUNT_NAME = () => process.env.INLOMAX_ACCOUNT_NAME || undefined;

const ADMIN_ALERT_EMAIL = () => process.env.ADMIN_ALERT_EMAIL;

const TRANSFER_URL = "https://api.payvessel.com/pms/api/external/request/wallet/transfer/";

/**
 * Forward `amount` to your configured Inlomax funding bank account.
 * Safe to call fire-and-forget — never throws.
 *
 * @param {Object} opts
 * @param {string} opts.sourceReference - the inbound deposit's transaction_reference (idempotency key)
 * @param {string} opts.userEmail - the depositing user's email, for audit trail
 * @param {number} opts.amount - amount to forward (already resolved, e.g. settle_amount)
 */
export async function forwardDepositToInlomax({ sourceReference, userEmail, amount }) {
  try {
    if (!INLOMAX_BANK_ACCOUNT() || !INLOMAX_BANK_CODE()) {
      console.error(
        "[INLOMAX TOPUP] INLOMAX_BANK_ACCOUNT / INLOMAX_BANK_CODE not configured — skipping transfer for",
        sourceReference
      );
      await alertFailure({ sourceReference, userEmail, amount, reason: "Missing INLOMAX_BANK_ACCOUNT/INLOMAX_BANK_CODE env config" });
      return;
    }

    if (!Number.isFinite(amount) || amount <= 0) {
      console.error("[INLOMAX TOPUP] Invalid amount, skipping:", amount, sourceReference);
      return;
    }

    // Deterministic, unique outbound reference derived from the inbound one.
    const transferReference = `INLOMAX-TOPUP-${sourceReference}`;

    // STEP 1: Reserve this transfer atomically. If a row already exists
    // for this source_reference, the unique index throws E11000 and we
    // stop here — this deposit has already triggered (or is currently
    // triggering) its transfer.
    let topupDoc;
    try {
      topupDoc = await InlomaxTopup.create({
        source_reference: sourceReference,
        transfer_reference: transferReference,
        user: userEmail,
        amount,
        status: "pending",
      });
    } catch (err) {
      if (err.code === 11000) {
        console.log("[INLOMAX TOPUP] Already processed or in-flight for", sourceReference, "— skipping duplicate.");
        return;
      }
      throw err;
    }

    // STEP 2: Call Payvessel's transfer endpoint.
    const headers = {
      "api-key": PAYVSSEL_APIKEY(),
      "api-secret": PAYVSSEL_SECRETKEY(),
      "Content-Type": "application/json",
    };

    const body = {
      amount: amount.toFixed(2),
      account_number: INLOMAX_BANK_ACCOUNT(),
      bank_code: INLOMAX_BANK_CODE(),
      narration: `Inlomax topup - ${sourceReference}`,
      reference: transferReference,
    };
    if (INLOMAX_ACCOUNT_NAME()) body.account_name = INLOMAX_ACCOUNT_NAME();

    let response;
    try {
      response = await axios.post(TRANSFER_URL, body, { headers, timeout: 20000 });
    } catch (err) {
      const raw = err.response?.data || { error: err.message };
      console.error("[INLOMAX TOPUP] Transfer request failed for", sourceReference, raw);
      topupDoc.status = "failed";
      topupDoc.failureReason = err.response?.data?.message || err.message;
      topupDoc.rawResponse = raw;
      await topupDoc.save();
      await alertFailure({ sourceReference, userEmail, amount, reason: topupDoc.failureReason, raw });
      return;
    }

    const data = response.data;

    // Payvessel returns status:true + data.status "pending" on accepted
    // transfers (per their docs, actual settlement is async). We record
    // that as "success" from OUR side (the transfer was accepted), since
    // confirming final bank settlement would need the transfer-status
    // endpoint / a separate webhook, which is out of scope here.
    if (data?.status === true) {
      topupDoc.status = "success";
      topupDoc.payvesselSessionId = data?.data?.session_id;
      topupDoc.rawResponse = data;
      await topupDoc.save();
      console.log(
        `[INLOMAX TOPUP] Forwarded ₦${amount} to Inlomax for deposit ${sourceReference} (session: ${data?.data?.session_id})`
      );
    } else {
      topupDoc.status = "failed";
      topupDoc.failureReason = data?.message || "Payvessel returned status:false";
      topupDoc.rawResponse = data;
      await topupDoc.save();
      await alertFailure({ sourceReference, userEmail, amount, reason: topupDoc.failureReason, raw: data });
    }
  } catch (err) {
    // Catch-all — this function must never throw into a webhook handler.
    console.error("[INLOMAX TOPUP] Unexpected error for", sourceReference, err.message);
    await alertFailure({ sourceReference, userEmail, amount, reason: err.message });
  }
}

async function alertFailure({ sourceReference, userEmail, amount, reason, raw }) {
  const to = ADMIN_ALERT_EMAIL();
  if (!to) {
    console.error("[INLOMAX TOPUP] ADMIN_ALERT_EMAIL not configured — cannot send failure alert.");
    return;
  }
  try {
    await sendInlomaxTopupFailedEmail({ to, sourceReference, userEmail, amount, reason, raw });
  } catch (e) {
    console.error("[INLOMAX TOPUP] Failed to send alert email:", e.message);
  }
}
