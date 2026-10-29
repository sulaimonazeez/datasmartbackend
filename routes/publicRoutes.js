// routes/publicRoutes.js
//
// Unauthenticated public endpoints.
// These are safe to call without any login token — they return
// read-only data that's already visible on the public pricing page.
// Rate-limited to prevent scraping abuse.

import express         from "express";
import rateLimit, { ipKeyGenerator } from "express-rate-limit";
import DataPlan from "../models/DataPlan.js";
import { applyPricing } from "../services/pricingService.js";
import CablePlan       from "../models/CablePlan.js";

const router = express.Router();

// Generous but not unlimited — one scraper shouldn't hammer the DB
const publicLimiter = rateLimit({
  windowMs: 60 * 1000,  // 1 minute
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => ipKeyGenerator(req),
  message: { message: "Too many requests. Please slow down." },
});

// ── GET /api/public/plans ──────────────────────────────────
// Returns current plans with their public prices.
// Query params:
//   type    = "data" | "cable"  (required)
//   network = "MTN" | "Airtel" | "Glo" | "9mobile"  (optional, data only)
//
// This endpoint exists so:
//   1. Third-party developers can fetch plans without registering first
//   2. The public pricing page can render plans server-side for SEO
//   3. Resellers can reference plans in their own apps before full integration
//
// Note: prices shown are PAYSTAR'S prices, not reseller-marked-up prices.
// Resellers use GET /api/reseller/v1/plans (authenticated) for their pricing.
router.get("/plans", publicLimiter, async (req, res) => {
  try {
    const { type, network } = req.query;

    if (!type || !["data", "cable"].includes(type)) {
      return res.status(400).json({
        success: false,
        message: "Query param 'type' is required: data | cable",
      });
    }

    if (type === "data") {
      const query = network ? { network: new RegExp(`^${network}$`, "i") } : {};
      const plans = await applyPricing(
        await DataPlan.find(query)
          .select("network serviceID dataPlan amount dataType validity -_id")
          .lean()
      );

      return res.status(200).json({
        success: true,
        count: plans.length,
        currency: "NGN",
        data: plans,
      });
    }

    // cable
    const plans = await CablePlan.find({})
      .select("serviceID cablePlan cable amount -_id")
      .lean();

    return res.status(200).json({
      success: true,
      count: plans.length,
      currency: "NGN",
      data: plans,
    });
  } catch (err) {
    console.error("[PUBLIC PLANS]", err.message);
    return res.status(500).json({ success: false, message: "Server error" });
  }
});

export default router;
