import jwt from "jsonwebtoken";
import User from "../models/UserDb.js";

// SECURITY FIX: previously this middleware only verified the JWT
// signature and trusted the payload completely for the token's full
// lifetime (7 days) — meaning banning a user (isActive: false) had NO
// effect on anyone already holding a valid token; they could keep
// transacting until their token naturally expired. Now every
// authenticated request re-checks isActive against the DB, so a ban
// takes effect immediately regardless of existing tokens.
export const verifyToken = async (req, res, next) => {
  try {
    let token = null;

    // 1. Try Authorization header first (production cross-domain fix)
    const authHeader = req.headers["authorization"];
    if (authHeader && authHeader.startsWith("Bearer ")) {
      token = authHeader.split(" ")[1];
    } else {
      // 2. Fall back to cookie (works when same-domain or cookie is sent)
      token = req.cookies?.access_token;
    }

    if (!token) {
      return res.status(401).json({ message: "No token provided" });
    }

    const decoded = jwt.verify(token, process.env.JWT_SECRET);

    const user = await User.findById(decoded.id).select("isActive");
    if (!user) {
      return res.status(401).json({ message: "Invalid or expired token" });
    }
    if (user.isActive === false) {
      return res.status(403).json({ message: "This account has been suspended." });
    }

    req.user = decoded;
    next();
  } catch (err) {
    console.error("JWT verification error:", err.message);
    return res.status(401).json({ message: "Invalid or expired token" });
  }
};
