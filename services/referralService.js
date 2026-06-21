// services/referralService.js
//
// Single source of truth for referral logic. Replaces:
//   - the O(n) full-table-scan code matching that lived in
//     referralController.js, createController.js, AND (duplicated a
//     third time, with its own inline bonus-paying logic) the orphaned
//     controllers/userCreate.js
//   - the publicly-callable POST /apis/reward-signup and
//     POST /apis/commission routes, which any logged-in user could hit
//     to credit arbitrary referral commission with no real verification
//     a transaction happened. Those code paths are now only reachable
//     from server-side calls in this file.
//
// Two bonuses, by design (see ReferralSettings):
//   1. refereeWelcomeBonus        — paid at signup, immediately.
//   2. referrerFirstTransactionBonus — paid to the referrer once the
//      referee's first purchase succeeds, NOT at signup. This is the
//      standard fintech anti-fraud pattern: don't pay the bigger
//      reward for an account that cost nothing to create — require it
//      to transact first.
// On top of that, the existing 2% ongoing commission (paid on every
// successful referee transaction, including the first) is preserved.

import crypto from "crypto";
import User from "../models/UserDb.js";
import Balance from "../models/Balance.js";
import Referral from "../models/Referral.js";
import ReferralTransaction from "../models/ReferralTransaction.js";
import ReferralSettings from "../models/ReferralSettings.js";

const SETTINGS_ID = "global";

// ── Settings ───────────────────────────────────────────────────
export async function getSettings() {
  let settings = await ReferralSettings.findById(SETTINGS_ID);
  if (!settings) settings = await ReferralSettings.create({ _id: SETTINGS_ID });
  return settings;
}

export async function updateSettings(patch) {
  const allowed = [
    "enabled",
    "refereeWelcomeBonus",
    "referrerFirstTransactionBonus",
    "commissionRate",
    "commissionEnabled",
    "maxReferralsPerIpPerDay",
  ];
  const $set = {};
  for (const key of allowed) {
    if (patch[key] !== undefined) $set[key] = patch[key];
  }
  return ReferralSettings.findByIdAndUpdate(
    SETTINGS_ID,
    { $set },
    { new: true, upsert: true, setDefaultsOnInsert: true }
  );
}

// ── Code generation (same algorithm as before — kept for backward
// compatibility with codes already shared by existing users) ────
export function generateReferralCode(userId) {
  return crypto.createHash("sha256").update(userId.toString()).digest("hex").slice(0, 8).toUpperCase();
}

// ── GET /validate/:code ──────────────────────────────────────────
export async function findReferrerByCode(code) {
  if (!code) return null;
  return User.findOne({ referralCode: code.trim().toUpperCase() }).select("_id firstName referralCode");
}

// ── Applied once, server-side, during signup. Never throws — a
// referral failure must never block account creation. ───────────
export async function applyReferralCode({ newUser, code, signupIp }) {
  if (!code) return null;

  try {
    const settings = await getSettings();
    if (!settings.enabled) return null;

    const normalizedCode = code.trim().toUpperCase();
    const referrer = await User.findOne({ referralCode: normalizedCode }).select("_id signupIp");
    if (!referrer) return null;
    if (referrer._id.toString() === newUser._id.toString()) return null; // self-referral

    // Defense in depth — the unique index on `referee` also enforces
    // "one referral per user" at the DB layer.
    const existing = await Referral.findOne({ referee: newUser._id });
    if (existing) return existing;

    // ── Fraud signals ──
    let flagged = false;
    let flagReason = null;

    if (signupIp && referrer.signupIp && signupIp === referrer.signupIp) {
      flagged = true;
      flagReason = "same_signup_ip_as_referrer";
    }

    if (!flagged && signupIp && settings.maxReferralsPerIpPerDay > 0) {
      const since = new Date(Date.now() - 24 * 60 * 60 * 1000);
      const recentFromIp = await Referral.countDocuments({ signupIp, createdAt: { $gte: since } });
      if (recentFromIp >= settings.maxReferralsPerIpPerDay) {
        flagged = true;
        flagReason = "ip_rate_exceeded";
      }
    }

    const referral = await Referral.create({
      referrer: referrer._id,
      referee: newUser._id,
      code: normalizedCode,
      signupIp: signupIp || null,
      flagged,
      flagReason,
      status: flagged ? "pending" : "active",
    });

    if (!flagged && settings.refereeWelcomeBonus > 0) {
      await payRefereeWelcomeBonus(referral, settings).catch((err) =>
        console.error("[referral] welcome bonus credit failed:", err.message)
      );
    }

    return referral;
  } catch (err) {
    // Duplicate-key race (two requests applying a referral for the
    // same brand-new user at once) lands here too — safe to swallow.
    console.error("[referral] applyReferralCode failed:", err.message);
    return null;
  }
}

async function payRefereeWelcomeBonus(referral, settings) {
  const amount = settings.refereeWelcomeBonus;
  if (!amount) return;

  try {
    await ReferralTransaction.create({
      referrer: referral.referrer,
      referee: referral.referee,
      type: "signup_bonus",
      amount,
      description: `Welcome bonus for joining via referral`,
      sourceTransactionId: referral._id, // referral _id doubles as the idempotency key for this one-off row
    });
  } catch (err) {
    if (err.code === 11000) return; // already paid — no-op
    throw err;
  }

  await Balance.findOneAndUpdate(
    { user: referral.referee },
    { $inc: { balance: amount } },
    { upsert: true }
  );
}

// ── Called from the purchase-completion code paths whenever a
// Purchase flips to "success". Handles BOTH the referrer's
// first-transaction bonus (once) and the ongoing % commission
// (every time). Safe to call multiple times for the same purchase —
// every credit is idempotent. ────────────────────────────────────
export async function processSuccessfulPurchase({ userId, amount, purchaseId }) {
  if (!userId || !amount || amount <= 0) return;

  try {
    const referral = await Referral.findOne({ referee: userId });
    if (!referral || referral.flagged) return; // no referral, or pending fraud review

    const settings = await getSettings();

    // First-transaction bonus to the referrer — pays out exactly once,
    // claimed atomically so two near-simultaneous purchases can't both
    // win the race.
    if (!referral.signupBonusPaid && settings.referrerFirstTransactionBonus > 0) {
      const claimed = await Referral.findOneAndUpdate(
        { _id: referral._id, signupBonusPaid: false },
        { $set: { signupBonusPaid: true, status: "rewarded" } },
        { new: true }
      );
      if (claimed) {
        await creditReferrer({
          referral: claimed,
          amount: settings.referrerFirstTransactionBonus,
          type: "signup_bonus",
          description: "First-transaction bonus for a referred user",
          sourceTransactionId: purchaseId,
        }).catch((err) => console.error("[referral] first-tx bonus failed:", err.message));
      }
    }

    // Ongoing commission — every successful transaction, including the
    // first. Idempotency comes from the unique (sourceTransactionId,
    // type) index on ReferralTransaction.
    if (settings.commissionEnabled && settings.commissionRate > 0 && purchaseId) {
      const commission = parseFloat((amount * settings.commissionRate).toFixed(2));
      if (commission > 0) {
        await creditReferrer({
          referral,
          amount: commission,
          type: "commission",
          description: `${(settings.commissionRate * 100).toFixed(0)}% commission on ₦${amount.toLocaleString()} transaction`,
          sourceTransactionId: purchaseId,
        }).catch((err) => console.error("[referral] commission credit failed:", err.message));
      }
    }
  } catch (err) {
    console.error("[referral] processSuccessfulPurchase failed:", err.message);
  }
}

async function creditReferrer({ referral, amount, type, description, sourceTransactionId }) {
  try {
    await ReferralTransaction.create({
      referrer: referral.referrer,
      referee: referral.referee,
      type,
      amount,
      description,
      sourceTransactionId,
    });
  } catch (err) {
    if (err.code === 11000) return; // already credited for this exact transaction — no-op
    throw err;
  }

  await Balance.findOneAndUpdate(
    { user: referral.referrer },
    { $inc: { balance: amount, commission: amount } },
    { upsert: true }
  );

  if (type === "commission") {
    await Referral.updateOne({ _id: referral._id }, { $inc: { totalCommissionEarned: amount } });
  }
}

// ── Admin: fraud review queue ────────────────────────────────────
export async function listFlaggedReferrals() {
  return Referral.find({ flagged: true })
    .populate("referrer", "firstName lastName email")
    .populate("referee", "firstName lastName email createdAt")
    .sort({ createdAt: -1 });
}

export async function approveFlaggedReferral(referralId) {
  const referral = await Referral.findById(referralId);
  if (!referral) throw new Error("Referral not found");
  if (!referral.flagged) return referral;

  referral.flagged = false;
  referral.status = "active";
  await referral.save();

  const settings = await getSettings();
  await payRefereeWelcomeBonus(referral, settings);
  return referral;
}

export async function rejectFlaggedReferral(referralId) {
  const referral = await Referral.findByIdAndUpdate(
    referralId,
    { $set: { flagged: false, status: "rejected" } },
    { new: true }
  );
  if (!referral) throw new Error("Referral not found");
  return referral;
}
