import express from "express";
import rateLimit from "express-rate-limit";
import { getSignupPrice, startTenantSignup, verifyTenantSignup } from "../controllers/tenantSignupController.js";

const router = express.Router();
const limit = (windowMs, max) =>
  rateLimit({ windowMs, max, standardHeaders: true, legacyHeaders: false, message: { success: false, message: "Too many requests. Please try again shortly." } });

router.get("/price", limit(10 * 60 * 1000, 120), getSignupPrice);
router.post("/start", limit(60 * 60 * 1000, 30), startTenantSignup);
router.post("/verify", limit(10 * 60 * 1000, 200), verifyTenantSignup);

export default router;
