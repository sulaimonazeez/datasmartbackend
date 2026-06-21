// middleware/notificationRateLimiter.js
//
// Throttles the campaign-send/schedule endpoints specifically — these
// can each kick off thousands of emails, so they get a much tighter
// limit than ordinary admin CRUD calls. Mirrors the existing
// resellerRateLimiter.js convention.

import rateLimit, { ipKeyGenerator } from "express-rate-limit";

export const notificationSendRateLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 10, // an admin can trigger at most 10 send/schedule actions per minute
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => (req.user?.id ? `admin:${req.user.id}` : ipKeyGenerator(req)),
  handler: (req, res) =>
    res.status(429).json({
      success: false,
      message: "Too many send/schedule requests. Please wait a moment.",
      retryAfter: 60,
    }),
});
