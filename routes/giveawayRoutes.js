// routes/giveawayRoutes.js

import express from "express";
import rateLimit, { ipKeyGenerator } from "express-rate-limit";
import { verifyToken } from "../middleware/authMiddleware.js";
import { isAdmin }     from "../middleware/roleMiddleware.js";
import {
  getActiveCampaign,
  claimGiveaway,
  getClaimHistory,
  createCampaign,
  editCampaign,
  activateCampaign,
  deactivateCampaign,
  listCampaigns,
  getCampaignAnalytics,
} from "../controllers/giveawayController.js";

const giveawayRouter = express.Router();

// ── Claim rate limiter ────────────────────────────────────────────────────
// Hard cap: 3 claim attempts per user per 15 minutes.
const claimLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 3,
  standardHeaders: true,
  legacyHeaders:   false,
  keyGenerator: (req) => {
    if (req.user?.id) return `uid:${req.user.id}`;
    return ipKeyGenerator(req);
  },
  message: { message: "Too many claim attempts. Please wait 15 minutes." },
});

// ── Public/user routes ────────────────────────────────────────────────────
giveawayRouter.get("/active",  getActiveCampaign);
giveawayRouter.post("/claim",  verifyToken, claimLimiter, claimGiveaway);
giveawayRouter.get("/history", verifyToken, getClaimHistory);

// ── Admin routes ──────────────────────────────────────────────────────────
giveawayRouter.post(  "/admin/campaign",                    verifyToken, isAdmin, createCampaign);
giveawayRouter.patch( "/admin/campaign/:id",                verifyToken, isAdmin, editCampaign);
giveawayRouter.get(   "/admin/campaigns",                   verifyToken, isAdmin, listCampaigns);
giveawayRouter.patch( "/admin/campaign/:id/activate",       verifyToken, isAdmin, activateCampaign);
giveawayRouter.patch( "/admin/campaign/:id/deactivate",     verifyToken, isAdmin, deactivateCampaign);
giveawayRouter.get(   "/admin/campaign/:id/analytics",      verifyToken, isAdmin, getCampaignAnalytics);

export default giveawayRouter;
