// ═══════════════════════════════════════════════════════════
// PayStar — Reseller Routes (complete)
//
// Auth (email/password — dashboard login):
//  POST /api/reseller/auth/register
//  POST /api/reseller/auth/login
//  POST /api/reseller/auth/logout
//  POST /api/reseller/auth/forgot-password
//  POST /api/reseller/auth/reset-password
//  GET  /api/reseller/auth/me          (JWT)
//  GET  /api/reseller/auth/keys        (JWT)
//  POST /api/reseller/auth/rotate-key  (JWT)
//
// Dashboard API (JWT — web dashboard calls these):
//  GET  /api/reseller/dash/balance
//  GET  /api/reseller/dash/plans
//  POST /api/reseller/dash/data
//  POST /api/reseller/dash/airtime
//  POST /api/reseller/dash/cable
//  GET  /api/reseller/dash/transactions
//  GET  /api/reseller/dash/dashboard
//  PUT  /api/reseller/dash/pricing
//
// Webhook (Payvessel calls — raw body, signature verified internally):
//  POST /api/reseller/webhook/fund
//
// API v1 (HMAC-signed — for reseller's own app integrations):
//  GET  /api/reseller/v1/balance
//  GET  /api/reseller/v1/plans
//  POST /api/reseller/v1/data
//  POST /api/reseller/v1/airtime
//  POST /api/reseller/v1/cable
//  GET  /api/reseller/v1/transactions
//  GET  /api/reseller/v1/dashboard
//  PUT  /api/reseller/v1/pricing
// ═══════════════════════════════════════════════════════════

import express    from "express";

import { resellerJwtMiddleware }                            from "../middleware/resellerJwtMiddleware.js";
import { resellerAuthMiddleware }                           from "../middleware/resellerAuthMiddleware.js";
import { resellerRateLimiter, resellerAuthRateLimiter }    from "../middleware/resellerRateLimiter.js";
import {
  registerReseller, loginReseller, logoutReseller,
  getMe, getApiKeys, forgotPasswordReseller,
  resetPasswordReseller, rotateApiKey,
}                                                          from "../controllers/resellerAuthController.js";
import {
  getBalance, getPlans, buyData, buyAirtime,
  buyCable, getTransactions,
}                                                          from "../controllers/resellerTransactionController.js";
import { getDashboard, updatePricing }                     from "../controllers/resellerDashboardController.js";
import { resellerWalletFundWebhook }                       from "../controllers/resellerWebhookController.js";
import { resellerApplication }                             from "../controllers/resellerController.js";
import { getTenant, payTenantSetupFee, updateTenantDetails } from "../controllers/tenantController.js";
import { getPublicTenant } from "../controllers/tenantPublicController.js";
import { generateMyVirtualAccount } from "../controllers/resellerVirtualAccountController.js";

const router = express.Router();

// ── Tenant (white-label brand) onboarding ───────────────────
router.get( "/reseller/tenant",         resellerJwtMiddleware, getTenant);
router.post("/reseller/tenant/pay",     resellerJwtMiddleware, payTenantSetupFee);
router.put( "/reseller/tenant/details", resellerJwtMiddleware, updateTenantDetails);
router.get( "/tenant/public", getPublicTenant); // public: brand config by hostname
router.post("/reseller/dash/virtual-account", resellerJwtMiddleware, generateMyVirtualAccount);

// ── Keep old marketing form ──────────────────────────────────
router.post("/reseller-application", resellerApplication);

// ── Auth rate limiter (applies to login, register, password reset) ─
// Single source of truth now — this used to be a second, separately
// defined inline limiter (20/15min) that diverged from the one exported
// by resellerRateLimiter.js (10/15min, never actually wired in anywhere).
// That's the one wired in here now.
const authLimiter = resellerAuthRateLimiter;

// ── Email / password auth endpoints ─────────────────────────
router.post("/reseller/auth/register",        authLimiter, registerReseller);
router.post("/reseller/auth/login",           authLimiter, loginReseller);
router.post("/reseller/auth/logout",          logoutReseller);
router.post("/reseller/auth/forgot-password", authLimiter, forgotPasswordReseller);
router.post("/reseller/auth/reset-password",  authLimiter, resetPasswordReseller);
router.get( "/reseller/auth/me",              resellerJwtMiddleware, getMe);
router.get( "/reseller/auth/keys",            resellerJwtMiddleware, getApiKeys);
router.post("/reseller/auth/rotate-key",      resellerJwtMiddleware, rotateApiKey);

// ── Payvessel webhook ────────────────────────────────────────
// No auth — Payvessel calls this. Signature verified inside the controller.
// Raw body is captured in server.js before express.json() runs.
router.post("/reseller/webhook/fund", resellerWalletFundWebhook);

// ── Dashboard routes (JWT — web dashboard) ───────────────────
// Used by the React dashboard. Authenticated via httpOnly cookie or Bearer token.
const dash = express.Router();
dash.use(resellerJwtMiddleware);
dash.use(resellerRateLimiter);

dash.get("/balance",      getBalance);
dash.get("/plans",        getPlans);
dash.get("/transactions", getTransactions);
dash.get("/dashboard",    getDashboard);
dash.post("/data",        buyData);
dash.post("/airtime",     buyAirtime);
dash.post("/cable",       buyCable);
dash.put("/pricing",      updatePricing);

router.use("/reseller/dash", dash);

// ── API v1 routes (HMAC-signed — external integrations) ─────
// Used by resellers building their own apps on top of PayStar.
const v1 = express.Router();
v1.use(resellerAuthMiddleware);
v1.use(resellerRateLimiter);

v1.get("/balance",      getBalance);
v1.get("/plans",        getPlans);
v1.get("/transactions", getTransactions);
v1.get("/dashboard",    getDashboard);
v1.post("/data",        buyData);
v1.post("/airtime",     buyAirtime);
v1.post("/cable",       buyCable);
v1.put("/pricing",      updatePricing);

router.use("/reseller/v1", v1);

export default router;
