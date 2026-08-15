import User from "../models/UserDb.js";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import dotenv from "dotenv";
import { validationResult } from "express-validator";
import { recordLoginAttempt, checkFailedLoginThreshold } from "../services/securityService.js";

dotenv.config();

// req.ip respects Vercel's proxy headers as long as `trust proxy` is
// set (see server.js) — same convention createController.js uses for
// signupIp.
const getClientIp = (req) =>
  req.ip || req.headers["x-forwarded-for"]?.split(",")[0]?.trim() || null;

export const userLogin = async (req, res) => {
  const { email, password } = req.body;
  const errors = validationResult(req);

  if (!errors.isEmpty()) {
    return res.status(400).json({ errors: errors.array() });
  }

  const ip = getClientIp(req);
  const userAgent = req.headers["user-agent"] || null;
  const normalizedEmail = email.toLowerCase();

  try {
    const user = await User.findOne({ email: normalizedEmail });
    if (!user) {
      // ── Security: log + check brute-force threshold (fire-and-forget) ──
      recordLoginAttempt({ email: normalizedEmail, user: null, status: "failed_not_found", ip, userAgent })
        .catch((err) => console.error("[security] recordLoginAttempt failed:", err.message));
      checkFailedLoginThreshold({ email: normalizedEmail, ip })
        .catch((err) => console.error("[security] checkFailedLoginThreshold failed:", err.message));

      return res.status(404).json({ message: "User not found" });
    }

    const isMatch = await bcrypt.compare(password, user.password);
    if (!isMatch) {
      recordLoginAttempt({ email: normalizedEmail, user, status: "failed_password", ip, userAgent })
        .catch((err) => console.error("[security] recordLoginAttempt failed:", err.message));
      checkFailedLoginThreshold({ email: normalizedEmail, ip })
        .catch((err) => console.error("[security] checkFailedLoginThreshold failed:", err.message));

      return res.status(401).json({ message: "Invalid credentials" });
    }

    // ── Banned/suspended accounts must not be able to log in ──
    if (user.isActive === false) {
      recordLoginAttempt({ email: normalizedEmail, user, status: "failed_banned", ip, userAgent })
        .catch((err) => console.error("[security] recordLoginAttempt failed:", err.message));
      return res.status(403).json({ message: "This account has been suspended. Contact support if you believe this is a mistake." });
    }

    // ── Security: log success + new-device detection (fire-and-forget,
    // never blocks/affects the login response below) ──
    recordLoginAttempt({ email: normalizedEmail, user, status: "success", ip, userAgent })
      .catch((err) => console.error("[security] recordLoginAttempt failed:", err.message));

    const payload = {
      id: user._id,
      email: user.email,
      firstName: user.firstName,
      lastName: user.lastName,
      phoneNumber: user.phoneNumber,
      role: user.role,
    };

    const token = jwt.sign(payload, process.env.JWT_SECRET, {
      expiresIn: "7d",
    });

    // Set cookie (works in same-domain and some cross-domain setups)
    res.cookie("access_token", token, {
      httpOnly: true,
      secure: true,
      sameSite: "none",
      maxAge: 7 * 24 * 60 * 60 * 1000, // 7 days
    });

    // Also return token in body — this is the production fix for
    // cross-domain Vercel deployments where cookies get blocked
    return res.status(200).json({
      message: "Login successful",
      token, // ← frontend stores this and sends as Authorization header
      user: {
        id: user._id,
        firstName: user.firstName,
        lastName: user.lastName,
        email: user.email,
        phoneNumber: user.phoneNumber,
        role: user.role,
      },
    });

  } catch (err) {
    console.error(err);
    res.status(500).json({ message: "Server error" });
  }
};
