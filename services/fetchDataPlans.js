// services/fetchDataPlans.js
//
// Syncs DataPlan / CablePlan from Inlomax. Runs frequently (on a cron) by
// design — prices change and new plans get added on Inlomax's side often,
// so this is meant to be hit regularly, not just once.
//
// PREVIOUS VERSION did `deleteMany({})` then `create(plans)`. That left
// both collections completely empty for the gap between those two calls —
// every reseller hitting GET /v1/plans or POST /v1/data /v1/cable during
// that window got an empty list or "plan not found", for plans that
// hadn't even changed. Since this runs on a recurring cron, that's a
// self-inflicted outage on every sync, not a one-time cost.
//
// FIX: upsert each plan in place, keyed by its stable identity from
// Inlomax (serviceID, scoped by provider for data plans). Existing plans
// get their price/name/etc. updated atomically with no gap; new plans get
// inserted; plans Inlomax no longer returns get removed in a separate
// pass *after* the upsert, so at no point is a still-valid plan missing.

import axios from "axios";
import providers from "../config/providers.js";
import DataPlan from "../models/DataPlan.js";
import CablePlan from "../models/CablePlan.js";

export const fetchAndStoreInlomax = async () => {
  const provider = providers.inlomax;

  try {
    const response = await axios.get(
      provider.baseURL + provider.endpoints.data,
      { headers: provider.headers, timeout: 20_000 }
    );

    const plans = provider.transformResponse(response.data);
    const cable = provider.transformCableResponse(response.data);

    if (!plans.length || !cable.length) {
      throw new Error("No valid plans found in Inlomax response — leaving existing plans untouched");
    }

    // ── Data plans: upsert keyed by (provider, serviceID) ─────────────
    const dataOps = plans.map((plan) => ({
      updateOne: {
        filter: { provider: plan.provider, serviceID: plan.serviceID },
        update: { $set: plan },
        upsert: true,
      },
    }));
    const dataResult = await DataPlan.bulkWrite(dataOps, { ordered: false });

    // Remove plans Inlomax no longer returns (stale catalog entries) —
    // happens AFTER the upsert above, so currently-valid plans were never
    // missing at any point during this sync.
    const currentDataIds = plans.map((p) => p.serviceID);
    const removedData = await DataPlan.deleteMany({
      provider: "inlomax",
      serviceID: { $nin: currentDataIds },
    });

    // ── Cable plans: upsert keyed by serviceID ─────────────────────────
    const cableOps = cable.map((plan) => ({
      updateOne: {
        filter: { serviceID: plan.serviceID },
        update: { $set: plan },
        upsert: true,
      },
    }));
    const cableResult = await CablePlan.bulkWrite(cableOps, { ordered: false });

    const currentCableIds = cable.map((p) => p.serviceID);
    const removedCable = await CablePlan.deleteMany({
      serviceID: { $nin: currentCableIds },
    });

    const summary = {
      dataPlans: { synced: plans.length, upserted: dataResult.upsertedCount, modified: dataResult.modifiedCount, removed: removedData.deletedCount },
      cablePlans: { synced: cable.length, upserted: cableResult.upsertedCount, modified: cableResult.modifiedCount, removed: removedCable.deletedCount },
    };

    console.log("✅ Plan sync complete:", JSON.stringify(summary));
    return summary;
  } catch (err) {
    console.error("❌ Error fetching/storing Inlomax data:", err.message);
    throw err; // let the caller (cron route) report failure instead of swallowing it
  }
};
