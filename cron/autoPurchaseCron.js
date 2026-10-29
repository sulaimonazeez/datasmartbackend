// cron/autoPurchaseCron.js
//
// Previously this called the provider APIs directly and never touched the
// user's Balance at all — every recurring auto-purchase was effectively
// free, silently draining PayStar's provider float with no corresponding
// wallet deduction. It also defaulted a missing airtime amount to the raw
// planId string, which could send garbage values as the purchase amount.
// Now routed through the same transactionEngine used by the manual
// purchase flows, so scheduled purchases get identical wallet safety,
// idempotency, and refund-on-failure behavior.

import AutoPurchase from "../models/AutoPurchase.js";
import DataPlan from "../models/DataPlan.js";
import Purchase from "../models/PurchaseSchema.js";
import { getSellingPrice } from "../services/pricingService.js";
import { runPurchase } from "../services/transactionEngine.js";
import { purchaseAirtime } from "../services/processAirtime.js";
import { purchaseData } from "../services/processData.js";

const advanceNextRun = (item) => {
  const next = new Date(item.nextRun);
  if (item.schedule === "daily") next.setDate(next.getDate() + 1);
  else if (item.schedule === "weekly") next.setDate(next.getDate() + 7);
  else if (item.schedule === "monthly") next.setMonth(next.getMonth() + 1);
  return next;
};

export const runAutoPurchase = async () => {
  try {
    const now = new Date();
    console.log("⏰ Running auto purchase cron at:", now);

    const due = await AutoPurchase.find({ isActive: true, nextRun: { $lte: now } });
    console.log(`📌 Found ${due.length} due auto-purchase(s)`);

    for (const item of due) {
      try {
        console.log("🚀 Processing:", { id: item._id, phone: item.phone, type: item.serviceType });

        // Idempotency key tied to this schedule + the exact run it was due
        // for. If the cron is ever invoked twice for the same due item
        // (overlapping Vercel cron triggers, manual + scheduled trigger,
        // a retry after a timeout, etc.) this guarantees the user is
        // never charged twice for the same scheduled run.
        const idempotencyKey = `auto-${item._id}-${item.nextRun.toISOString()}`;

        let amount;
        let providerCall;
        let costPrice = null;

        if (item.serviceType === "data") {
          // Plan price resolved server-side from the authoritative
          // DataPlan record at execution time — prices can change between
          // when the schedule was created and when it actually runs, and
          // we never want to charge a stale amount.
          const plan = await DataPlan.findOne({ serviceID: item.planId });
          if (!plan) throw new Error(`Data plan ${item.planId} no longer exists`);
          costPrice = plan.amount; // provider cost
          amount = await getSellingPrice(plan); // cost + admin margin rule
          providerCall = () => purchaseData(item.planId, item.phone);
        } else if (item.serviceType === "airtime") {
          if (!item.amount) throw new Error("Auto-purchase has no amount configured for airtime");
          amount = item.amount;
          providerCall = () => purchaseAirtime(item.planId, item.phone, item.amount);
        } else {
          throw new Error("Invalid service type");
        }

        const result = await runPurchase({
          userId: item.user,
          serviceType: item.serviceType,
          amount,
          phone: item.phone,
          planId: item.planId,
          idempotencyKey,
          referencePrefix: "auto",
          onSuccess: async (purchaseDoc) => {
            if (costPrice == null) return;
            await Purchase.updateOne(
              { _id: purchaseDoc._id },
              { $set: { costPrice, profit: Math.round((amount - costPrice) * 100) / 100 } }
            ).catch((e) => console.error("[pricing] profit record failed:", e.message));
          },
          providerCall,
        });

        item.lastRun = now;
        if (result.body.status === "error") {
          item.lastError = result.body.message;
          item.retryCount = (item.retryCount || 0) + 1;
          console.error("❌ Auto purchase failed for", item.phone, "-", result.body.message);
        } else {
          item.lastError = undefined;
          item.retryCount = 0;
          console.log("✅", result.body.status === "success" ? "Success" : "Pending", "for:", item.phone);
        }
      } catch (err) {
        console.error("❌ Auto purchase failed:", err.message);
        item.lastError = err.message;
        item.retryCount = (item.retryCount || 0) + 1;
        item.lastRun = now;
        // Note: if the error happened inside runPurchase's wallet debit
        // step (e.g. insufficient funds), nothing was charged — there is
        // nothing to roll back. If it happened after, the engine itself
        // already handled the refund before this catch is ever reached.
      }

      // 🔁 Always advance nextRun, even on failure — a recurring schedule
      // shouldn't loop on the same due timestamp forever if one run fails
      // (e.g. insufficient funds); it should just try again next cycle.
      try {
        item.nextRun = advanceNextRun(item);
        await item.save();
      } catch (err) {
        console.error("⚠️ Failed to update nextRun:", err.message);
      }
    }
  } catch (err) {
    console.error("🔥 CRON SYSTEM ERROR:", err.message);
  }
};
