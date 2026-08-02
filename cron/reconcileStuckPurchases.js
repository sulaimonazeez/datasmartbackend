// cron/reconcileStuckPurchases.js
import Balance from "../models/Balance.js";
import Purchase from "../models/PurchaseSchema.js";
import { requeryInlomaxTransaction } from "../services/inlomaxRequery.js";

const STUCK_THRESHOLD_MS = 5 * 60 * 1000;

export const reconcileStuckPurchases = async () => {
  const cutoff = new Date(Date.now() - STUCK_THRESHOLD_MS);
  let reconciled = 0;
  let confirmed = 0;
  let retried = 0;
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
        // Provider delivered — do NOT refund
        await Purchase.findByIdAndUpdate(claimed._id, {
          status: "success",
          refundApplied: false,
          message: "Confirmed delivered via reconciliation requery",
        });
        console.log(`[reconcile] ✅ Confirmed SUCCESS ${claimed._id} — no refund`);
        confirmed++;

      } else if (providerStatus === "processing") {
        // Still in flight — put back and recheck next run
        await Purchase.findByIdAndUpdate(claimed._id, { status: "processing" });
        console.log(`[reconcile] ⏳ Still processing ${claimed._id} — rechecking next run`);
        retried++;

      } else if (providerStatus === "failed") {
        // Confirmed failed — safe to refund
        const refunded = await Balance.findOneAndUpdate(
          { user: claimed.user },
          { $inc: { balance: claimed.amount } },
          { new: true }
        );
        await Purchase.findByIdAndUpdate(claimed._id, {
          status: "failed",
          refundApplied: true,
          message: "Reconciled: provider confirmed failed, refunded automatically",
        });
        console.log(`[reconcile] 💰 Refunded ₦${claimed.amount} for ${claimed._id}, new balance: ${refunded?.balance}`);
        reconciled++;

      } else {
        // null — could not reach Inlomax, put back and retry next run
        await Purchase.findByIdAndUpdate(claimed._id, { status: "processing" });
        console.log(`[reconcile] ⚠️ Could not reach Inlomax for ${claimed._id} — will retry`);
        retried++;
      }

    } catch (err) {
      if (claimed) {
        await Purchase.findByIdAndUpdate(claimed._id, { status: "processing" }).catch(() => {});
      }
      console.error(`[reconcile] Error for ${purchase._id}:`, err.message);
      failed++;
    }
  }

  return { found: stuck.length, confirmed, reconciled, retried, failed };
};
