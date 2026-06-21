// routes/cronRoute.js
import express from "express";
import { runAutoPurchase } from "../cron/autoPurchaseCron.js";
import { reconcileStuckPurchases } from "../cron/reconcileStuckPurchases.js";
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


export default router;