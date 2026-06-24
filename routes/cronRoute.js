// routes/cronRoute.js
import express from "express";
import { runAutoPurchase } from "../cron/autoPurchaseCron.js";
import { reconcileStuckPurchases } from "../cron/reconcileStuckPurchases.js";
import { reconcileStuckResellerTransactions } from "../cron/reconcileStuckResellerTransactions.js";
import { runPlanSync } from "../cron/syncPlansCron.js";
import { verifyCronSecret } from "../middleware/cronSecretMiddleware.js";
import AutoPurchase from "../models/AutoPurchase.js";
const router = express.Router();

router.get("/auto-purchase", async (req, res) => {
  try {
    await runAutoPurchase();
    res.json({ success: true, message: "Auto purchase executed" });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// Sweeps Purchase records stuck in "processing" past a timeout (the
// engine crashed/redeployed between debiting the wallet and getting a
// provider response) and refunds them. See cron/reconcileStuckPurchases.js
// for the full reasoning.
router.get("/reconcile-purchases", async (req, res) => {
  try {
    const result = await reconcileStuckPurchases();
    res.json({ success: true, ...result });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// Reseller equivalent of the above — previously didn't exist at all, so
// a stuck reseller transaction had no automatic recovery path. See
// cron/reconcileStuckResellerTransactions.js for the full reasoning.
router.get("/reconcile-reseller-transactions", async (req, res) => {
  try {
    const result = await reconcileStuckResellerTransactions();
    res.json({ success: true, ...result });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// Resyncs DataPlan/CablePlan from Inlomax (prices + catalog changes).
// Secret-protected (unlike the routes above) because this one rewrites
// pricing data every reseller's markup is calculated on top of — getting
// it wrong or letting anyone trigger it is a direct revenue risk, not
// just a convenience endpoint. Call it as often as you want (e.g. every
// 15–30 min) — the underlying sync is now a zero-downtime upsert (see
// services/fetchDataPlans.js), so frequent calls are safe and
// intentional, not just tolerated.
router.get("/sync-plans", verifyCronSecret, async (req, res) => {
  try {
    const result = await runPlanSync();
    res.json({ success: true, ...result });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

export default router;
