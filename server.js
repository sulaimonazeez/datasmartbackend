import dotenv from "dotenv";
dotenv.config();
import express      from "express";
import connectDb    from "./config/db.js";
import morgan       from "morgan";
import cors         from "cors";
import helmet       from "helmet";
import cookieParser from "cookie-parser";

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

import "./models/ResellerAccount.js";
import "./models/ResellerApiKey.js";
import "./models/ResellerTransaction.js";
import "./models/ResellerAuditLog.js";
import "./models/ResellerWalletFunding.js";
import { autoRegisterModels } from "./utils/autoRegisterModels.js";
import { runAutoPurchase }    from "./cron/autoPurchaseCron.js";

connectDb();
const app = express();

// tbe routes is down below
// Vercel sits in front of this app as a proxy — without this, req.ip
// and express-rate-limit's IP-based keying would all resolve to
// Vercel's internal proxy IP instead of the real client IP. Affects
// the referral fraud signals (signupIp) and every IP-keyed rate
// limiter (notificationRateLimiter, resellerRateLimiter, referralRateLimiter).
app.set("trust proxy", 1);

app.use(helmet({ contentSecurityPolicy: false, crossOriginResourcePolicy: false }));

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
if (process.env.NODE_ENV !== "test") app.use(morgan("dev"));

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
