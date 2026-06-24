// ═══════════════════════════════════════════════════════════
// PayStar — Per-Reseller Rate Limiter (Production Safe)
// - IPv6 safe (uses ipKeyGenerator)
// - Per-reseller limiting (primary)
// - Fallback to IP (safe)
// - Includes audit logging
//
// NOTE ON SCALE: this uses the default in-memory store. On Vercel
// serverless, each warm function instance has its own memory, so the
// "60/min per reseller" limit is really "60 x (number of warm
// instances)" under real concurrency — it will undercount actual
// traffic. Move to a shared store (e.g. rate-limit-redis + Upstash)
// before relying on this for real abuse prevention at scale.
// ═══════════════════════════════════════════════════════════

import rateLimit, { ipKeyGenerator } from "express-rate-limit";

const WINDOW_MS = 60 * 1000; // 1 minute

export const resellerRateLimiter = rateLimit({
  windowMs: WINDOW_MS,
  max: 60, // 60 requests per minute per reseller
  standardHeaders: true,
  legacyHeaders: false,

  keyGenerator: (req) => {
    if (req.reseller?._id) {
      return `reseller:${req.reseller._id.toString()}`;
    }
    return ipKeyGenerator(req);
  },

  handler: (req, res) => {
    if (req.writeAudit) {
      req.writeAudit(429, "rate_limited");
    }
    return res.status(429).json({
      success: false,
      message: "Rate limit exceeded. Max 60 requests per minute.",
      error: { code: "RATE_LIMITED" },
      retryAfter: Math.ceil(WINDOW_MS / 1000),
    });
  },
});

// ───────────────────────────────────────────────────────────
// Auth Rate Limiter (Strict) — single source of truth.
// Protects register, login, forgot-password, reset-password.
// This is the ONLY rate limiter for these routes now — previously
// resellerRoutes.js also defined its own separate inline limiter with
// slightly different numbers (20/15min vs this one's 10/15min); that
// duplication is removed, this is the one that's actually wired in.
// ───────────────────────────────────────────────────────────
export const resellerAuthRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,

  keyGenerator: (req) => ipKeyGenerator(req),

  handler: (req, res) => {
    return res.status(429).json({
      success: false,
      message: "Too many attempts. Please wait 15 minutes.",
      error: { code: "RATE_LIMITED" },
      retryAfter: 15 * 60,
    });
  },
});
