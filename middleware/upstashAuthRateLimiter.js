// middleware/upstashAuthRateLimiter.js
//
// Rate limiter for login/signup, backed by Upstash Redis instead of
// in-memory. Needed because on Vercel serverless, each cold-started
// instance gets its own separate in-memory counter — so the old
// express-rate-limit setup was effectively not limiting anything
// across instances. Redis is shared across all instances, so the
// 10-per-15-min cap actually holds now.
//
// Also keys off CF-Connecting-IP (Cloudflare's real-client-IP header)
// rather than req.ip, since Cloudflare's edge IPs were previously
// being misread as the client IP — see server.js for the related fix.

import { Ratelimit } from "@upstash/ratelimit";
import { Redis } from "@upstash/redis";

const redis = new Redis({
  url: process.env.UPSTASH_REDIS_REST_URL,
  token: process.env.UPSTASH_REDIS_REST_TOKEN,
});

const ratelimit = new Ratelimit({
  redis,
  limiter: Ratelimit.slidingWindow(10, "15 m"), // 10 requests per 15 minutes
  analytics: true,
  prefix: "paystar:auth",
});

export const authRateLimiter = async (req, res, next) => {
  try {
    const ip = req.headers["cf-connecting-ip"] || req.ip || "unknown";
    const { success, limit, remaining } = await ratelimit.limit(ip);

    res.setHeader("X-RateLimit-Limit", limit);
    res.setHeader("X-RateLimit-Remaining", remaining);

    if (!success) {
      return res.status(429).json({
        message: "Too many attempts. Please wait 15 minutes and try again.",
        code: "RATE_LIMITED",
      });
    }
    next();
  } catch (err) {
    // Fail OPEN on Redis errors — a rate-limiter outage should never
    // take down login/signup for real users. Logged so it's visible.
    console.error("[UPSTASH RATE LIMIT] Error, failing open:", err.message);
    next();
  }
};
