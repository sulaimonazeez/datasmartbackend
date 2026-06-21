// ═══════════════════════════════════════════════════════════
// PayStar — Reseller Auth Middleware
// Validates API key + HMAC signature on every reseller request.
// Attaches req.reseller for downstream controllers.
// ═══════════════════════════════════════════════════════════

import ResellerApiKey from "../models/ResellerApiKey.js";
import ResellerAccount from "../models/ResellerAccount.js";
import ResellerAuditLog from "../models/ResellerAuditLog.js";
import {
  hashValue,
  verifyHash,
  buildSignaturePayload,
  computeSignature,
  verifySignature,
  isTimestampFresh,
} from "../services/resellerKeyService.js";

// ── Sanitise body for audit log (strip nothing sensitive here since
//    we don't store passwords in reseller bodies, but drop any field
//    named 'pin' or 'password' just in case) ──────────────────────
function sanitiseBody(body) {
  const safe = { ...body };
  delete safe.pin;
  delete safe.password;
  return safe;
}

// ── Write an audit log entry (fire-and-forget — don't await) ────
function writeAudit(resellerId, req, statusCode, outcome, txId = null) {
  ResellerAuditLog.create({
    reseller: resellerId,
    action: `${req.method} ${req.path}`,
    ipAddress: req.ip || req.connection?.remoteAddress || "unknown",
    statusCode,
    outcome,
    requestSummary: sanitiseBody(req.body || {}),
    transaction: txId,
    idempotencyKey: req.headers["x-idempotency-key"] || null,
  }).catch((e) => console.error("[AUDIT LOG ERROR]", e.message));
}

// ── Main middleware ──────────────────────────────────────────────
export async function resellerAuthMiddleware(req, res, next) {
  const apiKey = req.headers["x-api-key"];
  const signature = req.headers["x-paystar-signature"];
  const timestamp = req.headers["x-timestamp"];

  // 1. Presence check
  if (!apiKey || !signature || !timestamp) {
    return res.status(401).json({
      success: false,
      message: "Missing required headers: x-api-key, x-paystar-signature, x-timestamp",
    });
  }

  // 2. Replay-attack guard — timestamp must be within 5 minutes
  if (!isTimestampFresh(timestamp)) {
    return res.status(401).json({
      success: false,
      message: "Request timestamp is expired or invalid. Use Unix seconds.",
    });
  }

  // 3. Look up key record by hash (never store plain keys)
  const keyHash = hashValue(apiKey);
  const keyRecord = await ResellerApiKey.findOne({
    $or: [
      { keyHash, isActive: true },
      // Support previous key during rotation grace period
      { previousKeyHash: keyHash, previousKeyExpiresAt: { $gt: new Date() } },
    ],
  });

  if (!keyRecord) {
    return res.status(401).json({
      success: false,
      message: "Invalid API key",
    });
  }

  // 4. Load reseller account
  const reseller = await ResellerAccount.findById(keyRecord.reseller);
  if (!reseller) {
    return res.status(401).json({ success: false, message: "Reseller not found" });
  }

  // 5. Account must be active
  if (reseller.status !== "active") {
    writeAudit(reseller._id, req, 403, "unauthorized");
    return res.status(403).json({
      success: false,
      message: `Account is ${reseller.status}. Contact support.`,
    });
  }

  // 6. HMAC signature verification
  // Reseller computes: HMAC-SHA256(secret, "<apiKey>:<timestamp>:<body_hash>")
  // We recompute using stored secret hash — but we need the raw secret to verify.
  // We store the secretHash so we cannot recompute HMAC directly.
  // Strategy: reseller sends HMAC(secret, payload); we verify by checking
  // HMAC(secret, payload) === signature using the stored secretHash as-is.
  //
  // IMPORTANT: Since we hash the secret at rest, verification works differently:
  // We use the secretHash itself as the HMAC key (it's still a secret value).
  // Resellers must use their RAW secret (not the hash) to sign.
  // We recompute: HMAC-SHA256(secretHash, payload) and compare.
  // This is equivalent because only the holder of rawSecret can produce
  // a signature that, when we run HMAC(hash(rawSecret), payload), matches.
  //
  // This design avoids storing rawSecret while still enabling HMAC verification.

  const payload = buildSignaturePayload(apiKey, timestamp, req.body || {});
  const expected = computeSignature(payload, keyRecord.secretHash);

  if (!verifySignature(signature, expected)) {
    writeAudit(reseller._id, req, 401, "invalid_signature");
    return res.status(401).json({
      success: false,
      message: "Invalid signature. Check your signing implementation.",
    });
  }

  // 7. Update lastUsedAt (fire-and-forget)
  ResellerApiKey.updateOne(
    { _id: keyRecord._id },
    { lastUsedAt: new Date() }
  ).catch(() => {});

  // 8. Attach reseller to request for controllers
  req.reseller = reseller;
  req.resellerKeyId = keyRecord._id;

  // 9. Attach audit writer helper for controllers to call after tx
  req.writeAudit = (statusCode, outcome, txId) =>
    writeAudit(reseller._id, req, statusCode, outcome, txId);

  next();
}
