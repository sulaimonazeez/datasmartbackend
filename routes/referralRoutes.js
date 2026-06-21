import express from "express";
import { getMyReferral, validateCode } from "../controllers/referralController.js";
import { verifyToken } from "../middleware/authMiddleware.js";
import { referralValidateRateLimiter } from "../middleware/referralRateLimiter.js";

const commissionRouter = express.Router();

// Protected — user must be logged in
commissionRouter.get("/refferal/my", verifyToken, getMyReferral);

// Public — called from the signup page to preview the referrer's name
commissionRouter.get("/validate/:code", referralValidateRateLimiter, validateCode);

// NOTE: POST /apply, POST /reward-signup, and POST /commission have
// been removed. They were reachable by any logged-in user and let
// anyone credit arbitrary referral commission with a fabricated
// transactionAmount — nothing verified a real transaction happened.
// That logic now lives in services/referralService.js and is only
// ever called server-side:
//   - applyReferralCode()      -> controllers/createController.js (at signup)
//   - processSuccessfulPurchase() -> buyBundleController.js, airtimeController.js,
//                                    cablePaymentControllers.js (on purchase success)
// Manual/support overrides live under /admin/referrals (admin-only).

export default commissionRouter;
