// cron/syncPlansCron.js
//
// Thin wrapper around fetchAndStoreInlomax for the cron route, matching
// the existing pattern in cron/autoPurchaseCron.js and
// cron/reconcileStuckPurchases.js — keeps the route handler itself tiny
// and testable in isolation from Express.

import { fetchAndStoreInlomax } from "../services/fetchDataPlans.js";

export const runPlanSync = async () => {
  console.log("⏰ Running plan sync cron at:", new Date().toISOString());
  return fetchAndStoreInlomax();
};
