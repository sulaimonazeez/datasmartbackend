// services/securityService.js
//
// Single source of truth for the Security & Trust System. Every public
// function here is designed to be called fire-and-forget (like
// referralService.processSuccessfulPurchase) — a security-tracking
// failure must NEVER block a login or a purchase. Internally that
// means every function swallows its own errors and just logs them.
//
// Three jobs:
//   1. recordLoginAttempt()        — log every login (success/fail),
//      detect + alert on new devices.
//   2. checkFailedLoginThreshold() — brute-force / credential-stuffing
//      detection, debounced so it doesn't spam an email per attempt.
//   3. flagSuspiciousTransaction() — "unusual transaction pattern"
//      detection (large amount or rapid-fire purchases), called from
//      the purchase-success hook alongside the referral hook.
//   4. notifyPasswordChanged()     — called from the password-reset flow.

import crypto from "crypto";
import User from "../models/UserDb.js";
import Purchase from "../models/PurchaseSchema.js";
import LoginActivity from "../models/LoginActivity.js";
import UserDevice from "../models/UserDevice.js";
import SecurityAlert from "../models/SecurityAlert.js";
import SecuritySettings from "../models/SecuritySettings.js";
import {
  sendNewDeviceLoginEmail,
  sendSuspiciousLoginEmail,
  sendPasswordChangedEmail,
  sendSuspiciousTransactionEmail,
} from "./emailService.js";

const SETTINGS_ID = "global";

// ── Settings ───────────────────────────────────────────────────
export async function getSettings() {
  let settings = await SecuritySettings.findById(SETTINGS_ID);
  if (!settings) settings = await SecuritySettings.create({ _id: SETTINGS_ID });
  return settings;
}

export async function updateSettings(patch) {
  const allowed = [
    "enabled",
    "newDeviceLoginAlertEnabled",
    "failedLoginThreshold",
    "failedLoginWindowMinutes",
    "largeTransactionAmount",
    "rapidTransactionCount",
    "rapidTransactionWindowMinutes",
  ];
  const $set = {};
  for (const key of allowed) {
    if (patch[key] !== undefined) $set[key] = patch[key];
  }
  return SecuritySettings.findByIdAndUpdate(
    SETTINGS_ID,
    { $set },
    { new: true, upsert: true, setDefaultsOnInsert: true }
  );
}

// ── Device fingerprint ────────────────────────────────────────
// Coarse, dependency-free "device" signal: sha256(userAgent). No
// client SDK / fingerprinting library required. Good enough to tell
// "same browser+OS as before" from "something new" — not meant to be
// forensic-grade, just enough to drive a useful login alert.
export function hashDevice(userAgent) {
  return crypto.createHash("sha256").update(userAgent || "unknown").digest("hex");
}

// ── 1. Login attempt recording + new-device detection ──────────
// Called from loginController for BOTH success and failure paths.
// Never throws.
export async function recordLoginAttempt({ email, user, status, ip, userAgent }) {
  try {
    const settings = await getSettings();
    if (!settings.enabled) return;

    const deviceHash = hashDevice(userAgent);
    let isNewDevice = false;

    if (status === "success" && user) {
      const existing = await UserDevice.findOne({ user: user._id, deviceHash });
      if (!existing) {
        isNewDevice = true;
        // Upsert guards against a race between two near-simultaneous
        // logins from the same brand-new device both seeing "no
        // existing row" — only one wins the insert, the alert below
        // still only fires once thanks to the same check pattern
        // referralService uses (create, swallow E11000 on race).
        try {
          await UserDevice.create({
            user: user._id,
            deviceHash,
            userAgent,
            firstSeenIp: ip,
            lastSeenIp: ip,
          });
        } catch (err) {
          if (err.code === 11000) isNewDevice = false; // lost the race — not actually new
          else throw err;
        }
      } else {
        existing.lastSeenIp = ip;
        existing.lastSeenAt = new Date();
        await existing.save();
      }
    }

    await LoginActivity.create({
      user: user?._id || null,
      emailAttempted: email,
      status,
      ip: ip || null,
      userAgent: userAgent || null,
      deviceHash,
      isNewDevice,
    });

    if (isNewDevice && settings.newDeviceLoginAlertEnabled && user) {
      await SecurityAlert.create({
        user: user._id,
        type: "new_device_login",
        message: `New device login from IP ${ip || "unknown"}`,
        metadata: { ip, userAgent },
      });
      sendNewDeviceLoginEmail({
        to: user.email,
        firstName: user.firstName,
        ip: ip || "unknown",
        userAgent: userAgent || "unknown",
      }).catch((err) => console.error("[security] new-device email failed:", err.message));
    }
  } catch (err) {
    console.error("[security] recordLoginAttempt failed:", err.message);
  }
}

// ── 2. Multiple-failed-logins detection (debounced) ─────────────
// Called from loginController on every failed attempt. Counts recent
// failures for this email within the configured window; if it crosses
// the threshold, sends ONE alert per window (won't re-fire on every
// subsequent failed attempt — checked via an existing un-reviewed
// SecurityAlert in the same window).
export async function checkFailedLoginThreshold({ email, ip }) {
  try {
    const settings = await getSettings();
    if (!settings.enabled) return;

    const since = new Date(Date.now() - settings.failedLoginWindowMinutes * 60 * 1000);
    const failedCount = await LoginActivity.countDocuments({
      emailAttempted: email,
      status: { $in: ["failed_password", "failed_not_found"] },
      createdAt: { $gte: since },
    });

    if (failedCount < settings.failedLoginThreshold) return;

    const user = await User.findOne({ email: email.toLowerCase() }).select("_id email firstName");
    if (!user) return; // nothing to alert — email doesn't match a real account

    const alreadyAlerted = await SecurityAlert.findOne({
      user: user._id,
      type: "multiple_failed_logins",
      createdAt: { $gte: since },
    });
    if (alreadyAlerted) return; // debounced — already alerted this window

    await SecurityAlert.create({
      user: user._id,
      type: "multiple_failed_logins",
      message: `${failedCount} failed login attempts in the last ${settings.failedLoginWindowMinutes} minutes`,
      metadata: { failedCount, ip },
    });

    sendSuspiciousLoginEmail({
      to: user.email,
      firstName: user.firstName,
      failedAttempts: failedCount,
      windowMinutes: settings.failedLoginWindowMinutes,
    }).catch((err) => console.error("[security] suspicious-login email failed:", err.message));
  } catch (err) {
    console.error("[security] checkFailedLoginThreshold failed:", err.message);
  }
}

// ── 3. Suspicious transaction detection ──────────────────────────
// Called from the purchase-success hook (buyBundleController,
// airtimeController, cablePaymentControllers) alongside
// referralService.processSuccessfulPurchase. Checks BOTH a large
// single-transaction threshold and a rapid-fire-transactions pattern.
export async function flagSuspiciousTransaction({ userId, amount, purchaseId, serviceType }) {
  try {
    const settings = await getSettings();
    if (!settings.enabled) return;

    const user = await User.findById(userId).select("email firstName");
    if (!user) return;

    if (amount >= settings.largeTransactionAmount) {
      await SecurityAlert.create({
        user: userId,
        type: "large_transaction",
        message: `Large transaction of ₦${amount.toLocaleString()} (${serviceType})`,
        metadata: { amount, serviceType, purchaseId },
      });
      sendSuspiciousTransactionEmail({
        to: user.email,
        firstName: user.firstName,
        amount,
        serviceType,
        reason: "large_amount",
      }).catch((err) => console.error("[security] large-transaction email failed:", err.message));
    }

    const since = new Date(Date.now() - settings.rapidTransactionWindowMinutes * 60 * 1000);
    const recentCount = await Purchase.countDocuments({
      user: userId,
      status: "success",
      createdAt: { $gte: since },
    });

    if (recentCount >= settings.rapidTransactionCount) {
      const alreadyAlerted = await SecurityAlert.findOne({
        user: userId,
        type: "rapid_transactions",
        createdAt: { $gte: since },
      });
      if (!alreadyAlerted) {
        await SecurityAlert.create({
          user: userId,
          type: "rapid_transactions",
          message: `${recentCount} successful transactions in the last ${settings.rapidTransactionWindowMinutes} minutes`,
          metadata: { recentCount, purchaseId },
        });
        sendSuspiciousTransactionEmail({
          to: user.email,
          firstName: user.firstName,
          amount,
          serviceType,
          reason: "rapid_succession",
        }).catch((err) => console.error("[security] rapid-transaction email failed:", err.message));
      }
    }
  } catch (err) {
    console.error("[security] flagSuspiciousTransaction failed:", err.message);
  }
}

// ── 4. Password-changed notification ──────────────────────────
// Called from authController.resetPassword AFTER the password update
// has already been committed. Never throws.
export async function notifyPasswordChanged({ userId, ip }) {
  try {
    const user = await User.findById(userId).select("email firstName");
    if (!user) return;

    await SecurityAlert.create({
      user: userId,
      type: "password_changed",
      message: "Password was changed",
      metadata: { ip },
    });

    await sendPasswordChangedEmail({ to: user.email, firstName: user.firstName });
  } catch (err) {
    console.error("[security] notifyPasswordChanged failed:", err.message);
  }
}

// ── Admin: read access for the dashboard ──────────────────────
export async function listAlerts({ page = 1, limit = 50, type, userId } = {}) {
  const query = {};
  if (type) query.type = type;
  if (userId) query.user = userId;

  const [alerts, total] = await Promise.all([
    SecurityAlert.find(query)
      .populate("user", "firstName lastName email")
      .sort({ createdAt: -1 })
      .skip((page - 1) * limit)
      .limit(limit),
    SecurityAlert.countDocuments(query),
  ]);

  return { alerts, page, limit, total, totalPages: Math.ceil(total / limit) };
}

export async function listLoginActivity({ page = 1, limit = 50, email, userId } = {}) {
  const query = {};
  if (email) query.emailAttempted = email.toLowerCase();
  if (userId) query.user = userId;

  const [activity, total] = await Promise.all([
    LoginActivity.find(query).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit),
    LoginActivity.countDocuments(query),
  ]);

  return { activity, page, limit, total, totalPages: Math.ceil(total / limit) };
}

export async function markAlertReviewed(alertId) {
  const alert = await SecurityAlert.findByIdAndUpdate(alertId, { reviewed: true }, { new: true });
  if (!alert) throw new Error("Alert not found");
  return alert;
}
