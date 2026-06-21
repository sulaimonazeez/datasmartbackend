// ═══════════════════════════════════════════════════════════
// PayStar — Per-Reseller Rate Limiter (Production Safe)
// - IPv6 safe (uses ipKeyGenerator)
// - Per-reseller limiting (primary)
// - Fallback to IP (safe)
// - Includes audit logging
// ═══════════════════════════════════════════════════════════

import rateLimit, { ipKeyGenerator } from "express-rate-limit";

// ───────────────────────────────────────────────────────────
// Base Config
// ───────────────────────────────────────────────────────────
const WINDOW_MS = 60 * 1000; // 1 minute

// ───────────────────────────────────────────────────────────
// Main Reseller Rate Limiter
// ───────────────────────────────────────────────────────────
export const resellerRateLimiter = rateLimit({
  windowMs: WINDOW_MS,
  max: 60, // 60 requests per minute per reseller
  standardHeaders: true,
  legacyHeaders: false,

  keyGenerator: (req) => {
    // ✅ Primary: Reseller-based limiting
    if (req.reseller?._id) {
      return `reseller:${req.reseller._id.toString()}`;
    }

    // ✅ Fallback: IPv6-safe IP limiting
    return ipKeyGenerator(req);
  },

  handler: (req, res) => {
    // ✅ Audit log (if available)
    if (req.writeAudit) {
      req.writeAudit(429, "rate_limited");
    }

    return res.status(429).json({
      success: false,
      message: "Rate limit exceeded. Max 60 requests per minute.",
      retryAfter: Math.ceil(WINDOW_MS / 1000),
    });
  },
});

// ───────────────────────────────────────────────────────────
// Auth Rate Limiter (Strict)
// Protects register, login, rotate-key endpoints
// ───────────────────────────────────────────────────────────
export const resellerAuthRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,

  keyGenerator: (req) => {
    // ✅ Always IP-based here (user not authenticated yet)
    return ipKeyGenerator(req);
  },

  handler: (req, res) => {
    return res.status(429).json({
      success: false,
      message: "Too many attempts. Please wait 15 minutes.",
      retryAfter: 15 * 60,
    });
  },
});