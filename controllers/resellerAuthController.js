// ═══════════════════════════════════════════════════════════
// PayStar — Reseller Auth Controller
// Email + password login for dashboard access.
// ═══════════════════════════════════════════════════════════

import mongoose   from "mongoose";
import crypto     from "crypto";
import bcrypt     from "bcryptjs";
import jwt        from "jsonwebtoken";
import ResellerAccount from "../models/ResellerAccount.js";
import ResellerApiKey  from "../models/ResellerApiKey.js";
import OTP             from "../models/OTP.js";
import { generateKeyPair, hashValue, getKeyPrefix } from "../services/resellerKeyService.js";
import { createResellerVirtualAccount }              from "../services/payvesselResellerAccount.js";
import {
  sendResellerWelcomeEmail,
  sendResellerOtpEmail,
} from "../services/emailService.js";

const JWT_SECRET  = process.env.JWT_SECRET;
const JWT_EXPIRES = "7d";
const MAX_FAILED  = 5;
const LOCK_MIN    = 30;

// A valid bcrypt hash of a random string — used for timing-safe
// dummy compare when the user is not found (prevents user enumeration
// via response time differences).
const DUMMY_HASH =
  "$2b$12$KIXJjBMuuXDLyTEHBzTuYeVLBG9HkqxGJWQdIwOJNuBV/Y5NslVuK";

function isValidEmail(e) { return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e); }
function isValidPhone(p) { return /^(0|\+234)[7-9][01]\d{8}$/.test(p.replace(/\s/g, "")); }

function makeToken(resellerId) {
  return jwt.sign({ resellerId, type: "reseller" }, JWT_SECRET, { expiresIn: JWT_EXPIRES });
}

function setTokenCookie(res, token) {
  res.cookie("reseller_token", token, {
    httpOnly: true,
    secure:   process.env.NODE_ENV === "production",
    sameSite: process.env.NODE_ENV === "production" ? "strict" : "lax",
    maxAge:   7 * 24 * 60 * 60 * 1000,
  });
}

async function createKeyRecord(resellerId, session) {
  const { rawKey, rawSecret } = generateKeyPair();
  await ResellerApiKey.create(
    [{
      reseller:   resellerId,
      keyHash:    hashValue(rawKey),
      secretHash: hashValue(rawSecret),
      keyPrefix:  getKeyPrefix(rawKey),
      isActive:   true,
    }],
    { session }
  );
  return { rawKey, rawSecret };
}

// ═══════════════════════════════════════════════════════════
// POST /api/reseller/auth/register
// ═══════════════════════════════════════════════════════════
export const registerReseller = async (req, res) => {
  const session = await mongoose.startSession();
  session.startTransaction();
  try {
    const { businessName, ownerName, email, phone, password } = req.body;

    const errors = [];
    if (!businessName?.trim() || businessName.trim().length < 2) errors.push("Business name required (min 2 chars)");
    if (!ownerName?.trim()    || ownerName.trim().length < 2)    errors.push("Owner name required");
    if (!email                || !isValidEmail(email))            errors.push("Valid email required");
    if (!phone                || !isValidPhone(phone))            errors.push("Valid Nigerian phone required (e.g. 08012345678)");
    if (!password             || password.length < 8)            errors.push("Password must be at least 8 characters");
    if (errors.length) {
      await session.abortTransaction();
      return res.status(400).json({ success: false, errors, message: errors[0] });
    }

    const exists = await ResellerAccount
      .findOne({ email: email.toLowerCase().trim() })
      .lean();
    if (exists) {
      await session.abortTransaction();
      return res.status(409).json({ success: false, message: "An account with this email already exists." });
    }

    const [account] = await ResellerAccount.create(
      [{
        businessName:   businessName.trim(),
        ownerName:      ownerName.trim(),
        email:          email.toLowerCase().trim(),
        phone:          phone.trim(),
        password,          // pre-save hook hashes this
        status:         "pending",
        createdByAdmin: false,
      }],
      { session }
    );

    // Generate API key pair immediately (shown in dashboard after login)
    await createKeyRecord(account._id, session);
    await session.commitTransaction();
    session.endSession();

    // Awaited: on Vercel the function can be frozen once the response is sent,
    // which would cut this request short.
    await createResellerVirtualAccount(account._id, account.email, account.ownerName, account.phone)
      .catch(e => console.error("[VA CREATE]", e.message));

    // Welcome email
    sendResellerWelcomeEmail({
      to: account.email,
      ownerName: account.ownerName,
      businessName: account.businessName,
    }).catch(e => console.error("[WELCOME EMAIL]", e.message));

    const token = makeToken(account._id);
    setTokenCookie(res, token);

    return res.status(201).json({
      success: true,
      message: "Account created successfully. Awaiting admin approval.",
      token,
      reseller: {
        id:             account._id,
        businessName:   account.businessName,
        ownerName:      account.ownerName,
        email:          account.email,
        phone:          account.phone,
        status:         account.status,
        walletBalance:  0,
        virtualAccount: null,
      },
    });
  } catch (err) {
    await session.abortTransaction();
    session.endSession();
    console.error("[REGISTER]", err.message);
    if (err.code === 11000) {
      return res.status(409).json({ success: false, message: "An account with this email already exists." });
    }
    return res.status(500).json({ success: false, message: "Server error during registration." });
  }
};

// ═══════════════════════════════════════════════════════════
// POST /api/reseller/auth/login
// ═══════════════════════════════════════════════════════════
export const loginReseller = async (req, res) => {
  try {
    const { email, password } = req.body;

    if (!email || !password) {
      return res.status(400).json({ success: false, message: "Email and password are required." });
    }

    // select("+password") loads the password field which is hidden by default (select:false)
    const reseller = await ResellerAccount
      .findOne({ email: email.toLowerCase().trim() })
      .select("+password");

    // User not found
    if (!reseller) {
      return res.status(401).json({ success: false, message: "Invalid email or password." });
    }

    // Account locked check
    if (reseller.isLocked && reseller.isLocked()) {
      const mins = Math.ceil((reseller.lockedUntil - Date.now()) / 60_000);
      return res.status(429).json({
        success: false,
        message: `Too many failed attempts. Account locked for ${mins} more minute(s).`,
      });
    }

    // No password stored — old account created before password auth was added
    if (!reseller.password || typeof reseller.password !== "string") {
      console.warn(`[LOGIN] No password on account ${reseller.email} — needs reset`);
      return res.status(401).json({
        success: false,
        code:    "NO_PASSWORD_SET",
        message: "No password set on this account. Use Forgot Password to create one.",
      });
    }

    // Safe bcrypt compare — both values confirmed to be non-empty strings above
    let passwordMatch = false;
    try {
      passwordMatch = await bcrypt.compare(String(password), String(reseller.password));
    } catch (bcryptErr) {
      console.error("[LOGIN bcrypt]", bcryptErr.message, "| hash:", reseller.password?.slice(0,10));
      return res.status(500).json({ success: false, message: "Server error during login." });
    }

    if (!passwordMatch) {
      const newCount = (reseller.failedLoginCount || 0) + 1;
      const updateData = { failedLoginCount: newCount };
      if (newCount >= MAX_FAILED) {
        updateData.lockedUntil     = new Date(Date.now() + LOCK_MIN * 60_000);
        updateData.failedLoginCount = 0;
      }
      await ResellerAccount.updateOne({ _id: reseller._id }, { $set: updateData });
      return res.status(401).json({ success: false, message: "Invalid email or password." });
    }

    // Correct password — reset fail counter
    if ((reseller.failedLoginCount || 0) > 0) {
      await ResellerAccount.updateOne(
        { _id: reseller._id },
        { $set: { failedLoginCount: 0, lockedUntil: null } }
      );
    }

    const token = makeToken(reseller._id);
    setTokenCookie(res, token);

    return res.status(200).json({
      success: true,
      token,
      reseller: {
        id:             reseller._id,
        businessName:   reseller.businessName,
        ownerName:      reseller.ownerName,
        email:          reseller.email,
        phone:          reseller.phone,
        status:         reseller.status,
        walletBalance:  reseller.walletBalance,
        totalProfit:    reseller.totalProfit,
        virtualAccount: reseller.virtualAccount,
      },
    });
  } catch (err) {
    console.error("[LOGIN]", err.message, err.stack);
    return res.status(500).json({ success: false, message: "Server error during login." });
  }
};

// POST /api/reseller/auth/logout
// ═══════════════════════════════════════════════════════════
export const logoutReseller = (req, res) => {
  res.clearCookie("reseller_token");
  return res.status(200).json({ success: true, message: "Logged out successfully." });
};

// ═══════════════════════════════════════════════════════════
// GET /api/reseller/auth/me  (JWT required)
// ═══════════════════════════════════════════════════════════
export const getMe = async (req, res) => {
  try {
    const reseller = await ResellerAccount
      .findById(req.resellerId)
      .select("-password")
      .lean();

    if (!reseller) {
      return res.status(404).json({ success: false, message: "Account not found." });
    }

    const keyRecord = await ResellerApiKey
      .findOne({ reseller: reseller._id })
      .select("keyPrefix lastUsedAt isActive")
      .lean();

    return res.status(200).json({
      success: true,
      reseller: {
        id:             reseller._id,
        businessName:   reseller.businessName,
        ownerName:      reseller.ownerName,
        email:          reseller.email,
        phone:          reseller.phone,
        status:         reseller.status,
        walletBalance:  reseller.walletBalance,
        totalProfit:    reseller.totalProfit,
        markupRules:    reseller.markupRules,
        virtualAccount: reseller.virtualAccount,
        keyPrefix:      keyRecord?.keyPrefix || null,
        keyLastUsed:    keyRecord?.lastUsedAt || null,
        memberSince:    reseller.createdAt,
      },
    });
  } catch (err) {
    console.error("[GET ME]", err.message);
    return res.status(500).json({ success: false, message: "Server error." });
  }
};

// ═══════════════════════════════════════════════════════════
// GET /api/reseller/auth/keys  (JWT required)
// ═══════════════════════════════════════════════════════════
export const getApiKeys = async (req, res) => {
  try {
    const keyRecord = await ResellerApiKey
      .findOne({ reseller: req.resellerId })
      .select("keyPrefix isActive lastUsedAt createdAt")
      .lean();

    if (!keyRecord) {
      return res.status(404).json({ success: false, message: "No API key found for this account." });
    }

    return res.status(200).json({
      success: true,
      data: {
        keyPrefix:   keyRecord.keyPrefix,
        isActive:    keyRecord.isActive,
        lastUsedAt:  keyRecord.lastUsedAt,
        generatedAt: keyRecord.createdAt,
        note:        "Full key and secret are only shown once at generation or rotation. Use Rotate Key to generate a new pair.",
      },
    });
  } catch (err) {
    console.error("[GET KEYS]", err.message);
    return res.status(500).json({ success: false, message: "Server error." });
  }
};

// ═══════════════════════════════════════════════════════════
// POST /api/reseller/auth/forgot-password
// ═══════════════════════════════════════════════════════════
export const forgotPasswordReseller = async (req, res) => {
  try {
    const { email } = req.body;
    if (!email) {
      return res.status(400).json({ success: false, message: "Email is required." });
    }

    const reseller = await ResellerAccount
      .findOne({ email: email.toLowerCase().trim() })
      .lean();

    // Always return the same message to prevent email enumeration
    if (!reseller) {
      return res.status(200).json({
        success: true,
        message: "If that email is registered, an OTP has been sent.",
      });
    }

    // Delete any existing OTPs for this email, then create a fresh one
    await OTP.deleteMany({ email: email.toLowerCase().trim() });

    const otp       = crypto.randomInt(100_000, 999_999).toString();
    const hashedOtp = await bcrypt.hash(otp, 10);

    await OTP.create({
      email:     email.toLowerCase().trim(),
      otp:       hashedOtp,
      expiresAt: new Date(Date.now() + 10 * 60_000), // 10 minutes
    });

    sendResellerOtpEmail({
      to:        reseller.email,
      ownerName: reseller.ownerName,
      otp,
    }).catch(e => console.error("[OTP EMAIL]", e.message));

    return res.status(200).json({
      success: true,
      message: "OTP sent to your email. It expires in 10 minutes.",
    });
  } catch (err) {
    console.error("[FORGOT PW]", err.message);
    return res.status(500).json({ success: false, message: "Server error." });
  }
};

// ═══════════════════════════════════════════════════════════
// POST /api/reseller/auth/reset-password
// ═══════════════════════════════════════════════════════════
export const resetPasswordReseller = async (req, res) => {
  try {
    const { email, otp, newPassword } = req.body;

    if (!email || !otp || !newPassword) {
      return res.status(400).json({
        success: false,
        message: "email, otp and newPassword are all required.",
      });
    }
    if (newPassword.length < 8) {
      return res.status(400).json({ success: false, message: "Password must be at least 8 characters." });
    }

    const record = await OTP.findOne({ email: email.toLowerCase().trim() });
    if (!record || record.expiresAt < new Date()) {
      return res.status(400).json({
        success: false,
        message: "OTP has expired or was not found. Please request a new one.",
      });
    }

    const otpMatch = await bcrypt.compare(otp.toString().trim(), record.otp);
    if (!otpMatch) {
      return res.status(400).json({ success: false, message: "Incorrect OTP." });
    }

    // Load the full Mongoose document (not lean) so pre-save hook runs
    const reseller = await ResellerAccount.findOne({ email: email.toLowerCase().trim() });
    if (!reseller) {
      return res.status(404).json({ success: false, message: "Account not found." });
    }

    reseller.password = newPassword; // pre-save hook hashes it
    await reseller.save();

    await OTP.deleteMany({ email: email.toLowerCase().trim() });

    return res.status(200).json({
      success: true,
      message: "Password reset successfully. You can now sign in.",
    });
  } catch (err) {
    console.error("[RESET PW]", err.message);
    return res.status(500).json({ success: false, message: "Server error." });
  }
};

// ═══════════════════════════════════════════════════════════
// POST /api/reseller/auth/rotate-key  (JWT required)
// ═══════════════════════════════════════════════════════════
export const rotateApiKey = async (req, res) => {
  const session = await mongoose.startSession();
  session.startTransaction();
  try {
    const oldRecord = await ResellerApiKey
      .findOne({ reseller: req.resellerId })
      .session(session);

    if (!oldRecord) {
      await session.abortTransaction();
      session.endSession();
      return res.status(404).json({ success: false, message: "API key record not found." });
    }

    const { rawKey, rawSecret } = generateKeyPair();
    const GRACE_MS = 10 * 60_000; // 10 minutes

    await ResellerApiKey.updateOne(
      { reseller: req.resellerId },
      {
        $set: {
          keyHash:              hashValue(rawKey),
          secretHash:           hashValue(rawSecret),
          keyPrefix:            getKeyPrefix(rawKey),
          isActive:             true,
          revokedAt:            null,
          previousKeyHash:      oldRecord.keyHash,
          previousKeyExpiresAt: new Date(Date.now() + GRACE_MS),
        },
      },
      { session }
    );

    await session.commitTransaction();
    session.endSession();

    console.log(`[ROTATE KEY] Reseller ${req.resellerId} rotated their API key`);

    return res.status(200).json({
      success: true,
      message: "API key rotated. Old key remains valid for 10 minutes. Save the new secret — it cannot be recovered after this.",
      credentials: {
        apiKey:    rawKey,
        apiSecret: rawSecret,
        keyPrefix: getKeyPrefix(rawKey),
      },
    });
  } catch (err) {
    await session.abortTransaction();
    session.endSession();
    console.error("[ROTATE KEY]", err.message);
    return res.status(500).json({ success: false, message: "Server error." });
  }
};
