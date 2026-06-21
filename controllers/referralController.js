// controllers/referralController.js
//
// Thin HTTP layer over services/referralService.js. The two endpoints
// that used to let any logged-in user trigger arbitrary reward/commission
// crediting (POST /reward-signup, POST /commission) are GONE — that
// logic now only runs server-side, from referralService.processSuccessfulPurchase(),
// called directly by the purchase-completion controllers. Same for
// POST /apply — referral codes are applied automatically at signup
// (controllers/createController.js) rather than as a separate
// user-callable step nothing in the frontend ever called anyway.

import Balance from "../models/Balance.js";
import Referral from "../models/Referral.js";
import ReferralTransaction from "../models/ReferralTransaction.js";
import User from "../models/UserDb.js";
import { findReferrerByCode } from "../services/referralService.js";

// ── GET /apis/refferal/my ────────────────────────────────────
// Returns current user's referral code, stats, and history
export const getMyReferral = async (req, res) => {
  try {
    const userId = req.user.id;

    const [me, referrals, transactions, balance] = await Promise.all([
      User.findById(userId).select("referralCode"),
      Referral.find({ referrer: userId }).populate("referee", "firstName lastName email createdAt").sort({ createdAt: -1 }),
      ReferralTransaction.find({ referrer: userId }).populate("referee", "firstName lastName email").sort({ createdAt: -1 }).limit(50),
      Balance.findOne({ user: userId }),
    ]);

    const totalEarned = transactions.reduce((sum, t) => sum + t.amount, 0);
    const activeReferrals = referrals.filter((r) => r.status === "active" || r.status === "rewarded").length;
    const referralCode = me?.referralCode;

    res.status(200).json({
      code: referralCode,
      referralLink: `${process.env.FRONTEND_URL}/signup?ref=${referralCode}`,
      stats: {
        totalReferrals: referrals.length,
        activeReferrals,
        totalEarned,
        commissionBalance: balance?.commission || 0,
      },
      referrals: referrals.map((r) => ({
        id: r._id,
        user: r.referee,
        status: r.status,
        signupBonusPaid: r.signupBonusPaid,
        totalCommissionEarned: r.totalCommissionEarned,
        joinedAt: r.createdAt,
      })),
      transactions,
    });
  } catch (err) {
    console.error("getMyReferral error:", err);
    res.status(500).json({ message: "Something went wrong" });
  }
};

// ── GET /apis/validate/:code ───────────────────────────────────
// Check if a referral code is valid before signup
export const validateCode = async (req, res) => {
  try {
    const { code } = req.params;
    const referrer = await findReferrerByCode(code);
    if (!referrer) return res.status(404).json({ valid: false });
    res.status(200).json({ valid: true, referrerName: referrer.firstName });
  } catch (err) {
    res.status(500).json({ valid: false });
  }
};
