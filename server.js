import "./instrument.js";
import dotenv from "dotenv";
dotenv.config();
import express      from "express";
import connectDb    from "./config/db.js";
import morgan       from "morgan";
import cors         from "cors";
import helmet       from "helmet";
import walletFundingRoutes from "./routes/walletFundingRoutes.js";
import adminUsersRoutes from "./admin/usersAdminRoutes.js";
// ... // match whatever prefix your other admin routes use
import cookieParser from "cookie-parser";
//import autoPurchaseRoutes from "./routes/autoPurchaseRoutes.js";
import couponRoutes from "./routes/couponRoutes.js";
import electricityRoutes  from "./routes/electricityRoutes.js";
import examRoutes from "./routes/examRoutes.js";

// express-mongo-sanitize is incompatible with Express 5 (req.query is a
// read-only getter in Express 5 and cannot be reassigned). We sanitize
// in-place instead: walk the object tree and strip keys that start with
// "$" or contain ".".
function sanitizeInPlace(obj) {
  if (!obj || typeof obj !== "object") return;
  if (Buffer.isBuffer(obj)) return; // raw webhook bodies are opaque bytes
  for (const key of Object.keys(obj)) {
    if (key.startsWith("$") || key.includes(".")) {
      delete obj[key];
    } else {
      sanitizeInPlace(obj[key]);
    }
  }
}
function mongoSanitizeMiddleware(req, _res, next) {
  sanitizeInPlace(req.body);
  sanitizeInPlace(req.params);
  // req.query is read-only in Express 5 — mutate its properties instead
  sanitizeInPlace(req.query);
  next();
}

import rateLimit    from "express-rate-limit";
import { requestIdMiddleware } from "./middleware/requestId.js";

import myRoute            from "./routes/userRouter.js";
import commissionRouter   from "./routes/referralRoutes.js";
import cronRoute          from "./routes/cronRoute.js";
import autoPurchaseRoutes from "./routes/autoPurchaseRoutes.js";
import notificationRoutes from "./routes/notificationRoutes.js";
import notificationCampaignRoutes from "./routes/admin/notificationCampaignRoutes.js";
import cronNotificationRoutes   from "./routes/cronNotificationRoutes.js";
import userPreferencesRoutes    from "./routes/userPreferencesRoutes.js";
import authRoute          from "./routes/authRouter.js";
import adminRoute         from "./routes/adminRoute.js";
import resellerRouter     from "./routes/resellerRoutes.js";
import adminResellerRoutes from "./routes/adminResellerRoutes.js";
import adminPricingRoutes from "./routes/adminPricingRoutes.js";
import tenantSignupRoutes from "./routes/tenantSignupRoutes.js";
import adminReferralRoutes from "./admin/referralAdminRoutes.js";
import securityRoutes from "./routes/securityRoutes.js";
import adminSecurityRoutes from "./admin/securityAdminRoutes.js";
import analyticsRoutes from "./routes/analyticsRoutes.js";
import adminAnalyticsRoutes from "./admin/analyticsAdminRoutes.js";
import adminTransactionsRoutes from "./admin/transactionsAdminRoutes.js";
import adminPromotionsRoutes from "./admin/promotionsAdminRoutes.js";
import adminPurchasesRoutes from "./admin/purchasesAdminRoutes.js";
import publicRoutes    from "./routes/publicRoutes.js";
import giveawayRoutes  from "./routes/giveawayRoutes.js";
import pushRoutes      from "./routes/pushRoutes.js";
import cardRouter from "./routes/virtualCardRoutes.js";
import { globalErrorHandler } from "./services/shared/globalErrorHandler.js";
import streakRouter from "./routes/streakRoutes.js";
import { inlomaxWebhook } from "./controllers/inlomaxWebhook.js";

import "./models/ResellerAccount.js";
import "./models/ResellerApiKey.js";
import "./models/ResellerTransaction.js";
import "./models/ResellerAuditLog.js";
import "./models/ResellerWalletFunding.js";
import "./models/Tenant.js";
import "./models/TenantSignup.js";
import "./models/GiveawayCampaign.js";
import "./models/GiveawayClaim.js";
import "./models/VirtualCard.js";
import "./models/StreakModel.js";
import "./models/PushSubscription.js";
import { autoRegisterModels } from "./utils/autoRegisterModels.js";
import { runAutoPurchase }    from "./cron/autoPurchaseCron.js";
import * as Sentry from "@sentry/node";
import supportRoutes from "./routes/supportRoutes.js";
import realtimeRoute from "./routes/realtimeRoute.js";

connectDb();
const app = express();

// Vercel sits in front of this app as a proxy — trust it so req.ip
// and rate-limit IP keying resolve to the real client IP.
app.set("trust proxy", 1);

// SECURITY FIX: Cloudflare sits in front of this app, and its edge IPs
// were being picked up as the "client" IP by rate limiters — meaning
// every request from a bot looked like a different IP (Cloudflare's
// rotating edge nodes), fully defeating IP-based rate limiting.
// CF-Connecting-IP is Cloudflare's dedicated header with the REAL
// client IP, set by Cloudflare itself and not spoofable by the client
// (Cloudflare overwrites it on every request passing through their edge).
app.use((req, res, next) => {
  const cfIp = req.headers["cf-connecting-ip"];
  if (cfIp) {
    Object.defineProperty(req, "ip", { value: cfIp, configurable: true });
  }
  next();
});

// ── Security headers ─────────────────────────────────────────
app.use(
  helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc:     ["'self'"],
        scriptSrc:      ["'self'", "'unsafe-inline'", "https://js.paystack.co", "https://fonts.googleapis.com"],
        styleSrc:       ["'self'", "'unsafe-inline'", "https://fonts.googleapis.com"],
        fontSrc:        ["'self'", "https://fonts.gstatic.com"],
        imgSrc:         ["'self'", "data:", "blob:", "https:"],
        connectSrc:     ["'self'", "https://datasmart.com.ng", "https://api.paystack.co"],
        frameSrc:       ["'self'", "https://js.paystack.co"],
        objectSrc:      ["'none'"],
        upgradeInsecureRequests: [],
      },
    },
    crossOriginResourcePolicy: false,
  })
);

const allowedOrigins = [
  "http://localhost:5173", "http://localhost:3000",
  process.env.CLIENT_URL, "https://datasmart.com.ng", "https://www.datasmart.com.ng", "https://datasmartng.vercel.app",
].filter(Boolean);

app.use(cors({
  origin: (origin, cb) => {
    if (!origin || allowedOrigins.includes(origin) || origin.match(/^https:\/\/datasmart.*\.vercel\.app$/) || /^https:\/\/[a-z0-9-]+\.datasmart\.com\.ng$/.test(origin) || /^https:\/\/sulaimonazeez-datasmartng[a-z0-9-]*-sulaimonazeezs-projects\.vercel\.app$/.test(origin)) return cb(null, true);
    cb(new Error("CORS: not allowed"));
  },
  credentials: true,
}));

app.use(cookieParser());

// ── Request ID — stamps every request for log tracing ────
app.use(requestIdMiddleware);

// ── Raw body capture for Payvessel HMAC verification ─────────
// Payvessel signs the exact bytes it sends, so the signature can only be
// recomputed from the unparsed body. Both webhook paths are buffered here
// before express.json() runs, and req._body is set so the body parsers
// downstream skip a stream that has already been consumed (re-reading it
// throws "stream is not readable" and turns every delivery into a 500).
const PAYVESSEL_WEBHOOK_PATHS = new Set([
  "/api/reseller/webhook/fund",
  "/api/payvessel/webhook",
]);

app.use((req, res, next) => {
  if (!PAYVESSEL_WEBHOOK_PATHS.has(req.path)) return next();

  const chunks = [];
  req.on("data", (chunk) => chunks.push(chunk));
  req.on("end", () => {
    const raw = Buffer.concat(chunks);
    req.rawBody = raw;
    req.body = raw;
    req._body = true;
    next();
  });
  req.on("error", next);
});

app.use(express.json({ limit: "8mb" }));
app.use(express.urlencoded({ extended: true, limit: "8mb" }));

// ── NoSQL injection sanitisation ─────────────────────────────
app.use(mongoSanitizeMiddleware);

if (process.env.NODE_ENV !== "production" && process.env.NODE_ENV !== "test") {
  app.use(morgan("dev"));
}

// ── Helper: normalise IPv4-mapped IPv6 addresses ─────────────
// express-rate-limit v8 throws ERR_ERL_KEY_GEN_IPV6 if a custom
// keyGenerator touches req.ip without stripping the ::ffff: prefix
// that Node appends to IPv4 addresses on dual-stack systems.
// Every rate limiter in this file uses this helper.
function normaliseIp(req) {
  const raw = req.ip || "";
  return raw.startsWith("::ffff:") ? raw.slice(7) : raw;
}

// ── Global rate limiter ───────────────────────────────────────
const globalLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 300,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => normaliseIp(req),
  message: { message: "Too many requests. Please try again later." },
  skip: (req) => {
    return req.path === "/api/reseller/webhook/fund" || req.path === "/api/payvessel/webhook";
  },
});
app.use(globalLimiter);

// ── Routes ───────────────────────────────────────────────────
app.use("/api", authRoute);
app.use("/api", resellerRouter);
app.use("/",    adminResellerRoutes);
app.use("/api/wallet-funding", walletFundingRoutes);
app.use("/api/coupons", couponRoutes);
app.use("/api/admin/pricing", adminPricingRoutes);
app.use("/api/tenant-signup", tenantSignupRoutes);
app.use("/api/auto-purchase", autoPurchaseRoutes);
app.use("/api/cron",          cronRoute);
app.use("/api/notifications", notificationRoutes);
app.use("/api/admin/notifications", notificationCampaignRoutes);
app.use("/api/cron/notifications",  cronNotificationRoutes);
app.use("/api/preferences",         userPreferencesRoutes);
app.use("/api/admin/referrals", adminReferralRoutes);
app.use("/api/admin/users", adminUsersRoutes);
app.use("/api/exam", examRoutes);
app.use("/api/security", securityRoutes);
app.use("/api/admin/security", adminSecurityRoutes);
app.use("/api/analytics", analyticsRoutes);
app.use("/api/admin/analytics", adminAnalyticsRoutes);
app.use("/api/admin/transactions", adminTransactionsRoutes);
app.use("/api/admin/promotions", adminPromotionsRoutes);
app.use("/api/admin/purchases", adminPurchasesRoutes);
app.use("/apis",              commissionRouter);
app.use("/api/public",   publicRoutes);
app.use("/api/giveaway", giveawayRoutes);
app.use("/api/push",     pushRoutes);
app.use("/api/cards", cardRouter);
app.use("/api/streak", streakRouter);
app.use("/api/realtime", realtimeRoute);
app.post("/api/inlomax/webhook", express.json(), inlomaxWebhook);
//app.use("/api/auto-purchase", autoPurchaseRoutes);
app.use("/api/electricity",   electricityRoutes);
app.use("/api/support", supportRoutes);
app.use(myRoute);
app.use(adminRoute);

app.use((req, res) => res.status(404).json({ message: "Route not found." }));

app.use(Sentry.expressErrorHandler());
app.use(globalErrorHandler);


const PORT   = process.env.PORT || 5000;
const server = app.listen(PORT, () => console.log(`✅ DataSmart running on port ${PORT}`));

// Graceful shutdown
["SIGTERM","SIGINT"].forEach(sig => process.on(sig, () => {
  console.log(`[SHUTDOWN] ${sig}`);
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(1), 30_000);
}));

process.on("unhandledRejection", (r) => console.error("[UNHANDLED]", r));
process.on("uncaughtException",  (e) => {
  console.error("[UNCAUGHT]", e.message);
  server.close(() => process.exit(1));
});

export default app;