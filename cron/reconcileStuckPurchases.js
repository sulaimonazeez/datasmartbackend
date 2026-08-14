// cron/reconcileStuckPurchases.js
//
// IMPORTANT (fixed 2026-07-26): this used to treat "unknown" the same
// as a resolvable retry case, and inlomaxRequery.js used to collapse
// "unknown" straight into "failed" — the combination meant a purchase
// whose status we genuinely couldn't confirm got auto-refunded as if
// Inlomax had explicitly told us it failed. It hadn't. See
// services/inlomaxRequery.js for the root cause (querying with a
// reference Inlomax never received in the first place).
//
// New rule: "unknown" NEVER triggers a refund. If a purchase stays
// unresolvable past ESCALATION_THRESHOLD_MS, it's flagged for manual
// review (visible in the admin panel's transaction editor) and an admin
// alert fires once — instead of either silently refunding a possibly-
// successful purchase, or retrying forever with no visibility.

import Balance from "../models/Balance.js";
import Purchase from "../models/PurchaseSchema.js";
import { requeryInlomaxTransaction } from "../services/inlomaxRequery.js";

const STUCK_THRESHOLD_MS = 5 * 60 * 1000;        // 5 min — when a purchase first becomes eligible for reconciliation
const ESCALATION_THRESHOLD_MS = 6 * 60 * 60 * 1000; // 6 hours — beyond this, stop auto-retrying, ask a human

const NEEDS_REVIEW_MARKER = "NEEDS MANUAL REVIEW";

const ADMIN_ALERT_EMAIL = () => process.env.ADMIN_ALERT_EMAIL;

async function alertNeedsManualReview(purchase) {
  const to = ADMIN_ALERT_EMAIL();
  if (!to) return;
  try {
    const { sendInlomaxBalanceCheckFailedEmail } = await import("../services/emailService.js");
    await sendInlomaxBalanceCheckFailedEmail({
      to,
      raw: {
        note: "A purchase has been stuck unresolved for over 6 hours and could not be confirmed success or failed. It was NOT auto-refunded. Please check Inlomax's dashboard directly and resolve via the admin panel's transaction editor.",
        purchaseId: String(purchase._id),
        reference: purchase.reference,
        user: String(purchase.user),
        amount: purchase.amount,
        serviceType: purchase.serviceType,
        createdAt: purchase.createdAt,
      },
    });
  } catch (e) {
    console.error(`[reconcile] Failed to send manual-review alert for ${purchase._id}:`, e.message);
  }
}

export const reconcileStuckPurchases = async () => {
  const cutoff = new Date(Date.now() - STUCK_THRESHOLD_MS);
  let reconciled = 0;
  let confirmed = 0;
  let retried = 0;
  let escalated = 0;
  let failed = 0;

  const stuck = await Purchase.find({
    status: "processing",
    updatedAt: { $lt: cutoff },
  });

  console.log(`[reconcile] Found ${stuck.length} stuck purchase(s)`);

  for (const purchase of stuck) {
    let claimed = null;
    try {
      claimed = await Purchase.findOneAndUpdate(
        { _id: purchase._id, status: "processing" },
        { status: "reconciling" },
        { new: true }
      );
      if (!claimed) continue;

      const providerStatus = await requeryInlomaxTransaction(claimed);

      if (providerStatus === "success") {
        // Provider delivered — do NOT refund. Balance is unchanged from
        // the original debit, but read it fresh rather than assume, in
        // case other activity happened on the wallet since.
        const current = await Balance.findOne({ user: claimed.user });
        await Purchase.findByIdAndUpdate(claimed._id, {
          status: "success",
          refundApplied: false,
          message: "Confirmed delivered via reconciliation requery",
          balanceAfter: current?.balance,
        });
        console.log(`[reconcile] ✅ Confirmed SUCCESS ${claimed._id} — no refund`);
        confirmed++;

      } else if (providerStatus === "processing") {
        // Still in flight — put back and recheck next run
        await Purchase.findByIdAndUpdate(claimed._id, { status: "processing" });
        console.log(`[reconcile] ⏳ Still processing ${claimed._id} — rechecking next run`);
        retried++;

      } else if (providerStatus === "failed") {
        // ONLY an explicit, confirmed failure reaches this branch now —
        // see inlomaxRequery.js. Safe to refund.
        const refunded = await Balance.findOneAndUpdate(
          { user: claimed.user },
          { $inc: { balance: claimed.amount } },
          { new: true }
        );
        await Purchase.findByIdAndUpdate(claimed._id, {
          status: "failed",
          refundApplied: true,
          message: "Reconciled: provider confirmed failed, refunded automatically",
          balanceAfter: refunded?.balance,
        });
        console.log(`[reconcile] 💰 Refunded ₦${claimed.amount} for ${claimed._id}, new balance: ${refunded?.balance}`);
        reconciled++;

      } else {
        // "unknown" — could not confirm either way (unreachable,
        // unrecognized reference, ambiguous response). NEVER refund on
        // this. Either retry later, or escalate if it's been too long.
        const ageMs = Date.now() - new Date(claimed.createdAt).getTime();
        const alreadyEscalated = (claimed.message || "").includes(NEEDS_REVIEW_MARKER);

        if (ageMs > ESCALATION_THRESHOLD_MS && !alreadyEscalated) {
          await Purchase.findByIdAndUpdate(claimed._id, {
            status: "processing", // stays visible/queryable, NOT marked failed
            message: `⚠️ ${NEEDS_REVIEW_MARKER}: could not confirm status with provider after repeated attempts. Not refunded — verify manually via Inlomax dashboard and the admin transaction editor.`,
          });
          console.warn(`[reconcile] 🚩 Escalated ${claimed._id} for manual review — NOT refunded`);
          alertNeedsManualReview(claimed).catch(() => {});
          escalated++;
        } else {
          await Purchase.findByIdAndUpdate(claimed._id, { status: "processing" });
          console.log(`[reconcile] ⚠️ Unknown status for ${claimed._id} — will retry`);
          retried++;
        }
      }

    } catch (err) {
      if (claimed) {
        await Purchase.findByIdAndUpdate(claimed._id, { status: "processing" }).catch(() => {});
      }
      console.error(`[reconcile] Error for ${purchase._id}:`, err.message);
      failed++;
    }
  }

  return { found: stuck.length, confirmed, reconciled, retried, escalated, failed };
};
