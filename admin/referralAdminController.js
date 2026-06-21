// controllers/admin/referralAdminController.js
//
// Admin-only: configure referral economics and review fraud-flagged
// referrals (see services/referralService.js for the flagging logic).

import * as referralService from "../services/referralService.js";
import ReferralTransaction from "../models/ReferralTransaction.js";

// ── GET /admin/referrals/settings ──────────────────────────────
export const getSettings = async (req, res) => {
  try {
    const settings = await referralService.getSettings();
    res.status(200).json(settings);
  } catch (err) {
    res.status(500).json({ message: "Failed to load referral settings" });
  }
};

// ── PUT /admin/referrals/settings ──────────────────────────────
// Body: any subset of { enabled, refereeWelcomeBonus,
// referrerFirstTransactionBonus, commissionRate, commissionEnabled,
// maxReferralsPerIpPerDay }
export const updateSettings = async (req, res) => {
  try {
    const { commissionRate } = req.body;
    if (commissionRate !== undefined && (commissionRate < 0 || commissionRate > 1)) {
      return res.status(400).json({ message: "commissionRate must be between 0 and 1 (e.g. 0.02 for 2%)" });
    }
    const settings = await referralService.updateSettings(req.body);
    res.status(200).json(settings);
  } catch (err) {
    res.status(500).json({ message: "Failed to update referral settings" });
  }
};

// ── GET /admin/referrals/flagged ───────────────────────────────
export const getFlaggedReferrals = async (req, res) => {
  try {
    const referrals = await referralService.listFlaggedReferrals();
    res.status(200).json({ referrals });
  } catch (err) {
    res.status(500).json({ message: "Failed to load flagged referrals" });
  }
};

// ── POST /admin/referrals/:id/approve ──────────────────────────
export const approveReferral = async (req, res) => {
  try {
    const referral = await referralService.approveFlaggedReferral(req.params.id);
    res.status(200).json({ success: true, referral });
  } catch (err) {
    res.status(400).json({ message: err.message });
  }
};

// ── POST /admin/referrals/:id/reject ───────────────────────────
export const rejectReferral = async (req, res) => {
  try {
    const referral = await referralService.rejectFlaggedReferral(req.params.id);
    res.status(200).json({ success: true, referral });
  } catch (err) {
    res.status(400).json({ message: err.message });
  }
};

// ── GET /admin/referrals/transactions ──────────────────────────
// Paginated ledger of every referral payout (signup bonuses + commission).
export const getAllReferralTransactions = async (req, res) => {
  try {
    const page = Math.max(1, parseInt(req.query.page) || 1);
    const limit = Math.min(100, parseInt(req.query.limit) || 50);

    const [transactions, total] = await Promise.all([
      ReferralTransaction.find()
        .populate("referrer", "firstName lastName email")
        .populate("referee", "firstName lastName email")
        .sort({ createdAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit),
      ReferralTransaction.countDocuments(),
    ]);

    res.status(200).json({ transactions, page, limit, total, totalPages: Math.ceil(total / limit) });
  } catch (err) {
    res.status(500).json({ message: "Failed to load referral transactions" });
  }
};