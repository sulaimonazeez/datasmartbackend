// cron/reconcileStuckResellerTransactions.js
//
// Reseller equivalent of cron/reconcileStuckPurchases.js. Mirrors the
// same gap: services/resellerTransactionEngine.js debits the wallet and
// creates a "processing" ResellerTransaction, THEN calls the provider
// outside any DB lock (deliberately — see that file for why). If the
// process crashes/redeploys in that window, the transaction is left in
// "processing" forever with no automatic recovery. Previously this
// sweep didn't exist at all for resellers — only the regular end-user
// Purchase model had one.
//
// Same caveat applies: none of the provider integrations expose a
// status/requery endpoint, so this can only refund after a generous
// timeout, not confirm what actually happened on the provider's side.

import ResellerAccount from "../models/ResellerAccount.js";
import ResellerTransaction from "../models/ResellerTransaction.js";

const STUCK_THRESHOLD_MS = 5 * 60 * 1000; // 5 minutes — match the main reconciler's window

export const reconcileStuckResellerTransactions = async () => {
  const cutoff = new Date(Date.now() - STUCK_THRESHOLD_MS);
  let reconciled = 0;
  let failed = 0;

  const stuck = await ResellerTransaction.find({
    status: "processing",
    updatedAt: { $lt: cutoff },
  });

  console.log(`[reconcile-reseller] Found ${stuck.length} reseller transaction(s) stuck in "processing"`);

  for (const tx of stuck) {
    let claimed = null;
    try {
      // Atomic claim from "processing" -> "reconciling" so two overlapping
      // cron runs can't both refund the same transaction.
      claimed = await ResellerTransaction.findOneAndUpdate(
        { _id: tx._id, status: "processing" },
        { status: "reconciling" },
        { new: true }
      );
      if (!claimed) continue; // lost the race to another invocation, skip

      const refunded = await ResellerAccount.findOneAndUpdate(
        { _id: claimed.reseller },
        { $inc: { walletBalance: claimed.amountCharged } },
        { new: true }
      );

      await ResellerTransaction.findByIdAndUpdate(claimed._id, {
        status: "failed",
        refundApplied: true,
        message: "Reconciled: stuck in processing past timeout, refunded automatically",
      });

      console.log(
        `[reconcile-reseller] Refunded \u20a6${claimed.amountCharged} for transaction ${claimed._id} ` +
        `(reseller ${claimed.reseller}), new balance: ${refunded?.walletBalance}`
      );
      reconciled++;
    } catch (err) {
      console.error(`[reconcile-reseller] Failed to reconcile transaction ${tx._id}:`, err.message);
      // Put it back to "processing" so the next run retries it, rather
      // than leaving it parked in "reconciling" where nothing else
      // queries for it again.
      if (claimed) {
        await ResellerTransaction.findByIdAndUpdate(claimed._id, { status: "processing" }).catch(() => {});
      }
      failed++;
    }
  }

  return { reconciled, failed, found: stuck.length };
};
