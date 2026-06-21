// cron/reconcileStuckPurchases.js
//
// Gap: transactionEngine.js debits the wallet and creates a "processing"
// Purchase record, THEN calls the provider OUTSIDE the DB transaction
// (deliberately — to avoid holding a Mongo transaction open across a slow
// HTTP call). If the process crashes, redeploys, or OOMs in that window —
// after the debit, before the provider response is handled — the purchase
// is left in "processing" forever: money debited, nothing to ever resolve
// it. This is distinct from a "pending" status, which the engine sets
// deliberately when the provider itself says a request is still in
// flight; "stuck processing" means the engine never got to make that
// determination at all.
//
// None of the provider integrations in this codebase (processAirtime.js,
// processData.js, processCable.js) currently expose a status/requery
// endpoint, so this sweep cannot ask "did it actually go through?" — it
// can only refund after a generous timeout. That's a deliberate choice:
// an unfairly-charged user is worse than an occasional refund for a
// purchase that, rarely, may have actually succeeded on the provider's
// side. If a provider requery capability is added later, check status
// here first before refunding.

import Balance from "../models/Balance.js";
import Purchase from "../models/PurchaseSchema.js";

// Tune this to comfortably exceed the slowest realistic provider response
// time you've observed. Too short risks refunding a purchase that was
// just slow, not actually stuck.
const STUCK_THRESHOLD_MS = 5 * 60 * 1000; // 5 minutes

export const reconcileStuckPurchases = async () => {
  const cutoff = new Date(Date.now() - STUCK_THRESHOLD_MS);
  let reconciled = 0;
  let failed = 0;

  const stuck = await Purchase.find({
    status: "processing",
    updatedAt: { $lt: cutoff },
  });

  console.log(`[reconcile] Found ${stuck.length} purchase(s) stuck in "processing"`);

  for (const purchase of stuck) {
    let claimed = null;
    try {
      // Claim it first — atomic update from "processing" to "reconciling".
      // If two overlapping cron invocations both pick up the same stuck
      // record, only one of them will succeed here; the other gets null
      // and skips it. Prevents a double refund.
      claimed = await Purchase.findOneAndUpdate(
        { _id: purchase._id, status: "processing" },
        { status: "reconciling" },
        { new: true }
      );
      if (!claimed) continue; // lost the race to another invocation, skip

      const refunded = await Balance.findOneAndUpdate(
        { user: claimed.user },
        { $inc: { balance: claimed.amount } },
        { new: true }
      );

      await Purchase.findByIdAndUpdate(claimed._id, {
        status: "failed",
        refundApplied: true,
        message: "Reconciled: stuck in processing past timeout, refunded automatically",
      });

      console.log(
        `[reconcile] Refunded ₦${claimed.amount} for purchase ${claimed._id} ` +
        `(user ${claimed.user}), new balance: ${refunded?.balance}`
      );
      reconciled++;
    } catch (err) {
      console.error(`[reconcile] Failed to reconcile purchase ${purchase._id}:`, err.message);
      // If we successfully claimed it (moved to "reconciling") but the
      // refund step itself threw, put it back to "processing" so the
      // next run picks it up again instead of leaving it stuck in a
      // state nothing will ever query for again.
      if (claimed) {
        await Purchase.findByIdAndUpdate(claimed._id, { status: "processing" }).catch(() => {});
      }
      failed++;
    }
  }

  return { reconciled, failed, found: stuck.length };
};
