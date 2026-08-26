// utils/payvesselWebhook.js
//
// Shared Payvessel webhook verification helpers, used by both the user
// deposit webhook (controllers/payvesselWebhook.js) and the reseller
// funding webhook (controllers/resellerWebhookController.js).
//
// Per Payvessel's documentation
// (https://docs.payvessel.com/api-reference/webhook/verifying-webhooks):
//
//   1. Read the RAW request body exactly as received.
//   2. HMAC-SHA512 it with the account secret key (the "PVSECRET-…" value).
//   3. Constant-time compare against the HTTP_PAYVESSEL_HTTP_SIGNATURE header.
//   4. Only accept requests from Payvessel's published IPs.
//
// Step 1 is the part that is easy to get wrong: re-serialising an
// already-parsed body with JSON.stringify can change byte-for-byte
// content (whitespace, escaping) and silently break verification, so the
// raw Buffer is captured in server.js before any body parser runs and
// exposed as req.rawBody.

import crypto from "crypto";

// Payvessel's published webhook source IPs.
export const PAYVESSEL_IPS = ["3.255.23.38", "162.246.254.36"];

// The signature header name is literally "HTTP_PAYVESSEL_HTTP_SIGNATURE"
// (that is what Payvessel sends on the wire, not a CGI-mangled form of
// it). The alternates are accepted defensively in case a proxy rewrites
// it or Payvessel normalises the name in future.
const SIGNATURE_HEADERS = [
  "http_payvessel_http_signature",
  "payvessel-http-signature",
  "x-payvessel-signature",
];

export function getPayvesselSecret() {
  return (
    process.env.PAYVESSEL_SECRET_KEY ||
    process.env.PAYVSSEL_SECRETKEY ||
    process.env.PAVSSEL_SECRETKEY ||
    ""
  );
}

export function getSignatureHeader(req) {
  for (const name of SIGNATURE_HEADERS) {
    const value = req.headers[name];
    if (value) return String(value).trim();
  }
  return "";
}

// The raw request bytes Payvessel signed. server.js buffers these for the
// webhook paths; the JSON.stringify fallback only exists so a
// misconfigured route degrades to "signature will not match" rather than
// throwing.
export function getRawBody(req) {
  if (Buffer.isBuffer(req.rawBody)) return req.rawBody;
  if (Buffer.isBuffer(req.body)) return req.body;
  return Buffer.from(JSON.stringify(req.body ?? {}));
}

export function verifyPayvesselSignature(rawBody, incomingSignature, secret) {
  if (!secret || !incomingSignature) return false;

  const expected = crypto.createHmac("sha512", secret).update(rawBody).digest("hex");
  const provided = incomingSignature.toLowerCase();

  if (provided.length !== expected.length) return false;
  try {
    return crypto.timingSafeEqual(Buffer.from(provided, "hex"), Buffer.from(expected, "hex"));
  } catch {
    return false;
  }
}

// Resolve the caller's IP for the allowlist check. Payvessel documents
// reading the left-most X-Forwarded-For entry, which is what we do — but
// that value is client-supplied, so it is only ever used as a secondary
// signal. The HMAC signature is the authoritative gate.
export function getWebhookClientIp(req) {
  const forwarded = req.headers["x-forwarded-for"];
  const candidate =
    (typeof forwarded === "string" && forwarded.split(",")[0]) ||
    req.socket?.remoteAddress ||
    "";
  return candidate.trim().replace(/^::ffff:/, "");
}

// Enforcement switch.
//
// Deposits are live and continuous, so this defaults to "shadow": the
// signature is still computed and the outcome logged loudly on every
// request, but a failure does not reject the webhook. That makes it safe
// to deploy without any risk of dropping a real customer deposit while
// the signing configuration is confirmed against production traffic.
//
// Once the logs show `verified=true` for genuine deliveries, set
// PAYVESSEL_WEBHOOK_ENFORCE=true to fail closed. Unverified webhooks are
// then rejected with a 400 — Payvessel retries with backoff for 24h, so
// even a mistake here delays deposits rather than losing them.
export function isEnforcing() {
  return String(process.env.PAYVESSEL_WEBHOOK_ENFORCE || "").toLowerCase() === "true";
}

/**
 * Verify an incoming Payvessel webhook.
 *
 * @param {Object} [opts]
 * @param {string} [opts.label] - log prefix
 * @param {boolean} [opts.enforce] - override the global enforcement mode
 *   (the reseller webhook always enforces; the live user deposit webhook
 *   follows PAYVESSEL_WEBHOOK_ENFORCE)
 * @returns {{ accepted: boolean, verified: boolean, reason: string|null,
 *             enforcing: boolean, clientIp: string, rawBody: Buffer }}
 *   `verified` is the cryptographic truth; `accepted` is whether the
 *   caller should process the payload given the current enforcement mode.
 */
export function inspectPayvesselWebhook(req, { label = "WEBHOOK", enforce } = {}) {
  const rawBody = getRawBody(req);
  const secret = getPayvesselSecret();
  const signature = getSignatureHeader(req);
  const clientIp = getWebhookClientIp(req);
  const enforcing = enforce ?? isEnforcing();
  const ipAllowed = PAYVESSEL_IPS.includes(clientIp);

  let reason = null;
  if (!secret) reason = "secret_not_configured";
  else if (!signature) reason = "signature_missing";
  else if (!verifyPayvesselSignature(rawBody, signature, secret)) reason = "signature_mismatch";

  const verified = reason === null;

  console.log(
    JSON.stringify({
      tag: `[${label}] signature-check`,
      verified,
      reason,
      enforcing,
      clientIp,
      ipAllowed,
      hasSignatureHeader: Boolean(signature),
      bodyBytes: rawBody.length,
    })
  );

  return {
    accepted: verified || !enforcing,
    verified,
    reason,
    enforcing,
    clientIp,
    ipAllowed,
    rawBody,
  };
}
