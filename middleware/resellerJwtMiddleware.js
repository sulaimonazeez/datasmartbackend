// ═══════════════════════════════════════════════════════════
// PayStar — Reseller JWT Middleware
// For dashboard routes (login-based, NOT API key auth).
// Validates JWT cookie or Authorization header.
// Populates req.resellerId AND req.reseller for controllers.
// ═══════════════════════════════════════════════════════════
import jwt             from "jsonwebtoken";
import ResellerAccount from "../models/ResellerAccount.js";

export async function resellerJwtMiddleware(req, res, next) {
  const token =
    req.cookies?.reseller_token ||
    (req.headers.authorization?.startsWith("Bearer ") && req.headers.authorization.slice(7));

  if (!token) {
    return res.status(401).json({ success: false, message: "Not authenticated. Please log in." });
  }

  let decoded;
  try {
    decoded = jwt.verify(token, process.env.JWT_SECRET);
  } catch {
    res.clearCookie("reseller_token");
    return res.status(401).json({ success: false, message: "Session expired. Please log in again." });
  }

  if (decoded.type !== "reseller") {
    return res.status(401).json({ success: false, message: "Invalid token type." });
  }

  // Load the full reseller object so controllers work the same as with HMAC auth
  try {
    const reseller = await ResellerAccount.findById(decoded.resellerId);
    if (!reseller) {
      return res.status(401).json({ success: false, message: "Account not found." });
    }
    if (reseller.status === "blocked") {
      return res.status(403).json({ success: false, message: "Account is blocked. Contact support." });
    }
    req.resellerId = decoded.resellerId;
    req.reseller   = reseller; // same as HMAC middleware — controllers work without change
    next();
  } catch (err) {
    console.error("[JWT MW]", err.message);
    return res.status(500).json({ success: false, message: "Server error." });
  }
}
