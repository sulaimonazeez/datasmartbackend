// ═══════════════════════════════════════════════════════════
// PayStar — Reseller Key Service
// Handles API key generation, hashing, and HMAC verification.
// ═══════════════════════════════════════════════════════════

import crypto from "crypto";

// ── Constants ────────────────────────────────────────────────
const KEY_PREFIX = "psk_";    // "PayStar Key"
const SECRET_PREFIX = "pss_"; // "PayStar Secret"
const PREFIX_DISPLAY_LENGTH = 12; // chars shown in keyPrefix field

/**
 * Generate a new random API key + secret pair.
 * Returns plain-text values — show these ONCE, then hash and store.
 */
export function generateKeyPair() {
  const rawKey = KEY_PREFIX + crypto.randomBytes(32).toString("hex");
  const rawSecret = SECRET_PREFIX + crypto.randomBytes(40).toString("hex");
  return { rawKey, rawSecret };
}

/**
 * Hash a plain-text key or secret with SHA-256.
 * Use for storing in DB and for comparison on incoming requests.
 */
export function hashValue(plainText) {
  return crypto.createHash("sha256").update(plainText).digest("hex");
}

/**
 * Compare an incoming plain-text value against a stored hash.
 * Uses timing-safe comparison to prevent timing attacks.
 */
export function verifyHash(plainText, storedHash) {
  const incoming = hashValue(plainText);
  try {
    return crypto.timingSafeEqual(
      Buffer.from(incoming, "hex"),
      Buffer.from(storedHash, "hex")
    );
  } catch {
    return false;
  }
}

/**
 * Build the string a reseller must sign.
 * Format: "<apiKey>:<timestamp>:<body_hash>"
 * Body hash = SHA-256 of the JSON-stringified request body.
 *
 * @param {string} apiKey    - The reseller's plain-text API key
 * @param {string} timestamp - Unix timestamp as string (seconds)
 * @param {object} body      - The request body object
 */
export function buildSignaturePayload(apiKey, timestamp, body) {
  const bodyHash = crypto
    .createHash("sha256")
    .update(JSON.stringify(body))
    .digest("hex");
  return `${apiKey}:${timestamp}:${bodyHash}`;
}

/**
 * Compute the expected HMAC-SHA256 signature.
 *
 * @param {string} payload   - The string from buildSignaturePayload()
 * @param {string} rawSecret - The reseller's plain-text secret
 */
export function computeSignature(payload, rawSecret) {
  return crypto
    .createHmac("sha256", rawSecret)
    .update(payload)
    .digest("hex");
}

/**
 * Verify that an incoming HMAC signature is valid.
 * Constant-time comparison to prevent timing attacks.
 *
 * @param {string} incoming  - Signature sent in X-PayStar-Signature header
 * @param {string} expected  - Signature we computed from the request
 */
export function verifySignature(incoming, expected) {
  try {
    return crypto.timingSafeEqual(
      Buffer.from(incoming, "hex"),
      Buffer.from(expected, "hex")
    );
  } catch {
    return false;
  }
}

/**
 * Check that a request timestamp is within ±5 minutes of now.
 * Prevents replay attacks using old requests.
 *
 * @param {string|number} timestamp - Unix timestamp in seconds
 */
export function isTimestampFresh(timestamp) {
  const now = Math.floor(Date.now() / 1000);
  const ts = parseInt(timestamp, 10);
  if (isNaN(ts)) return false;
  return Math.abs(now - ts) <= 300; // 5-minute window
}

/**
 * Extract the display prefix from a raw key (first N chars).
 */
export function getKeyPrefix(rawKey) {
  return rawKey.slice(0, PREFIX_DISPLAY_LENGTH);
}
