import express from "express";
import rateLimit from "express-rate-limit";
import { getSignupPrice, startTenantSignup, verifyTenantSignup, markPaidByAdmin } from "../controllers/tenantSignupController.js";
import { verifyToken } from "../middleware/authMiddleware.js";
import { isAdmin } from "../middleware/roleMiddleware.js";

const router = express.Router();
const limit = (windowMs, max) =>
  rateLimit({ windowMs, max, standardHeaders: true, legacyHeaders: false, message: { success: false, message: "Too many requests. Please try again shortly." } });

router.get("/price", limit(10 * 60 * 1000, 120), getSignupPrice);
router.post("/start", limit(60 * 60 * 1000, 30), startTenantSignup);
router.post("/verify", limit(10 * 60 * 1000, 200), verifyTenantSignup);
// Admin only: confirm a payment by hand (e.g. while testing), then call /verify to create the account
router.post("/admin/mark-paid", verifyToken, isAdmin, markPaidByAdmin);

export default router;
