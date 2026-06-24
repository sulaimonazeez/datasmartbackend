// middleware/requestId.js
//
// Stamps every request with a unique ID that flows through to every log line.
// This makes it possible to trace a single transaction end-to-end across all
// the fire-and-forget calls that a purchase flow spawns.
//
// Usage:
//   console.log(`[${req.requestId}] Processing purchase for user ${userId}`);
//
// The ID is also sent back in X-Request-ID response header so client-side
// error reports can be correlated with server logs.

import crypto from "crypto";

export function requestIdMiddleware(req, res, next) {
  // Respect an incoming X-Request-ID if the client sent one (e.g. from a
  // reseller's integration that already stamped the request). Otherwise generate.
  const incoming = req.headers["x-request-id"];
  req.requestId = (incoming && /^[\w-]{8,64}$/.test(incoming))
    ? incoming
    : crypto.randomUUID();

  res.setHeader("X-Request-ID", req.requestId);
  next();
}
