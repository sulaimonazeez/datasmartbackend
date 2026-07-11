import dotenv from "dotenv";
dotenv.config();
import express      from "express";
import connectDb    from "./config/db.js";
import morgan       from "morgan";
import cors         from "cors";
import helmet       from "helmet";
import cookieParser from "cookie-parser";
// express-mongo-sanitize is incompatible with Express 5 (req.query is a
// read-only getter in Express 5 and cannot be reassigned). We sanitize
// in-place instead: walk the object tree and strip keys that start with
// "$" or contain ".".
function sanitizeInPlace(obj) {
  if (!obj || typeof obj !== "object") return;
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
import adminReferralRoutes from "./admin/referralAdminRoutes.js";
import securityRoutes from "./routes/securityRoutes.js";
import adminSecurityRoutes from "./admin/securityAdminRoutes.js";
import analyticsRoutes from "./routes/analyticsRoutes.js";
import adminAnalyticsRoutes from "./admin/analyticsAdminRoutes.js";
import publicRoutes    from "./routes/publicRoutes.js";
import giveawayRoutes  from "./routes/giveawayRoutes.js";
import { inlomaxWebhook } from "../controllers/inlomaxWebhook.js";

import "./models/ResellerAccount.js";
import "./models/ResellerApiKey.js";
import "./models/ResellerTransaction.js";
import "./models/ResellerAuditLog.js";
import "./models/ResellerWalletFunding.js";
import "./models/GiveawayCampaign.js";
import "./models/GiveawayClaim.js";
import { autoRegisterModels } from "./utils/autoRegisterModels.js";
import { runAutoPurchase }    from "./cron/autoPurchaseCron.js";

connectDb();
const app = express();

// Vercel sits in front of this app as a proxy — trust it so req.ip
// and rate-limit IP keying resolve to the real client IP.
app.set("trust proxy", 1);

// ── Security headers ─────────────────────────────────────────
// CSP enabled with sensible defaults that allow the Vite SPA to
// work normally. Inline styles/scripts from the SPA are allowed
// via unsafe-inline (required for Framer Motion and inline Helmet tags).
// Tighten further once a nonce-based approach is implemented.
app.use(
  helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc:     ["'self'"],
        scriptSrc:      ["'self'", "'unsafe-inline'", "https://js.paystack.co", "https://fonts.googleapis.com"],
        styleSrc:       ["'self'", "'unsafe-inline'", "https://fonts.googleapis.com"],
        fontSrc:        ["'self'", "https://fonts.gstatic.com"],
        imgSrc:         ["'self'", "data:", "blob:", "https:"],
        connectSrc:     ["'self'", "https://paystar.com.ng", "https://api.paystack.co"],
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
  process.env.CLIENT_URL, "https://paystar.com.ng", "https://www.paystar.com.ng",
].filter(Boolean);

app.use(cors({
  origin: (origin, cb) => {
    if (!origin || allowedOrigins.includes(origin) || origin.endsWith(".vercel.app")) return cb(null, true);
    cb(new Error("CORS: not allowed"));
  },
  credentials: true,
}));

app.use(cookieParser());

// ── Request ID — stamps every request for log tracing ────
app.use(requestIdMiddleware);

// ── Raw body capture for Payvessel HMAC verification ─────────
// Must come BEFORE express.json() so req.body is the raw Buffer
// for webhook routes, and parsed JSON for everything else.
app.use((req, res, next) => {
  if (req.path === "/api/reseller/webhook/fund") {
    let raw = [];
    req.on("data", chunk => raw.push(chunk));
    req.on("end",  ()    => {
      req.body = Buffer.concat(raw);
      next();
    });
  } else {
    next();
  }
});

app.use(express.json({ limit: "1mb" }));
app.use(express.urlencoded({ extended: true, limit: "1mb" }));

// ── NoSQL injection sanitisation ─────────────────────────────
// Strip MongoDB operators ($where, $gt, etc.) from req.body,
// req.params, and req.query. Installed as a dependency but was
// never applied. Runs after body parsing so the body exists.
app.use(mongoSanitizeMiddleware);

if (process.env.NODE_ENV !== "production" && process.env.NODE_ENV !== "test") {
  app.use(morgan("dev"));
}

// ── Global rate limiter ───────────────────────────────────────
// Protects all routes as a baseline. Per-route limits (auth,
// reseller) are tighter and applied separately below. This is
// specifically for Vercel-serverless, so the note about in-memory
// stores in resellerRateLimiter.js applies here too — upgrade to
// Upstash Redis before relying on this for serious abuse prevention.
const globalLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 300,
  standardHeaders: true,
  legacyHeaders: false,
  message: { message: "Too many requests. Please try again later." },
  skip: (req) => {
    // Skip for webhook (Payvessel needs to post freely)
    return req.path === "/api/reseller/webhook/fund" || req.path === "/api/payvessel/webhook";
  },
});
app.use(globalLimiter);

// ── Routes ───────────────────────────────────────────────────
app.use("/api", authRoute);
app.use("/api", resellerRouter);
app.use("/",    adminResellerRoutes);
app.use("/api/auto-purchase", autoPurchaseRoutes);
app.use("/api/cron",          cronRoute);
app.use("/api/notifications", notificationRoutes);
app.use("/api/admin/notifications", notificationCampaignRoutes);
app.use("/api/cron/notifications",  cronNotificationRoutes);
app.use("/api/preferences",         userPreferencesRoutes);
app.use("/api/admin/referrals", adminReferralRoutes);
app.use("/api/security", securityRoutes);
app.use("/api/admin/security", adminSecurityRoutes);
app.use("/api/analytics", analyticsRoutes);
app.use("/api/admin/analytics", adminAnalyticsRoutes);
app.use("/apis",              commissionRouter);
app.use("/api/public",   publicRoutes);
app.use("/api/giveaway", giveawayRoutes);
app.post("/api/inlomax/webhook", express.json(), inlomaxWebhook);
app.use(myRoute);
app.use(adminRoute);

app.use((req, res) => res.status(404).json({ message: "Route not found." }));

app.use((err, req, res, next) => {
  console.error("[ERROR]", err.message);
  if (err.message?.includes("CORS")) return res.status(403).json({ message: "Not allowed by CORS." });
  res.status(err.status || 500).json({ message: err.message || "Internal Server Error" });
});

const PORT   = process.env.PORT || 5000;
const server = app.listen(PORT, () => console.log(`✅ PayStar running on port ${PORT}`));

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
