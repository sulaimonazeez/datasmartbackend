// middleware/referralRateLimiter.js
//
// GET /apis/validate/:code is public (called from the signup page
// before a user has an account) — without a limit it's an easy way to
// enumerate valid referral codes by brute force. Mirrors the existing
// notificationRateLimiter.js / resellerRateLimiter.js convention.

import rateLimit, { ipKeyGenerator } from "express-rate-limit";

export const referralValidateRateLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 20, // generous enough for a real signup flow, tight enough to block brute-forcing codes
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => ipKeyGenerator(req),
  handler: (req, res) =>
    res.status(429).json({ valid: false, message: "Too many attempts. Please wait a moment." }),
});
