/**
 * controllers/streakController.js
 *
 * Streak system — buy anything ≥ ₦400 for 7 consecutive days
 * → earn a free 300MB data bundle delivered to any number.
 *
 * Streak rules:
 *   - Only purchases ≥ ₦400 count
 *   - Must purchase on consecutive calendar days (WAT timezone)
 *   - Missing a day resets streak to 0
 *   - Completing 7 days adds 1 pending reward
 *   - User claims reward by selecting network + phone number
 */

import Streak from "../models/StreakModel.js";
import DataPlan from "../models/DataPlan.js";
import { purchaseData } from "../services/processData.js";
import Purchase from "../models/PurchaseSchema.js";
import logger from "../services/shared/logger.js";

// Free 300MB serviceIDs per network
const STREAK_REWARD = {
  mtn:    "290",
  airtel: "104",
  glo:    "416",
};

const MIN_PURCHASE_AMOUNT = 400;
const STREAK_TARGET       = 7;

// Get today's date in WAT (UTC+1) as "YYYY-MM-DD"
function getTodayWAT() {
  return new Date(Date.now() + 60 * 60 * 1000)
    .toISOString()
    .slice(0, 10);
}

function getYesterdayWAT() {
  return new Date(Date.now() + 60 * 60 * 1000 - 86400000)
    .toISOString()
    .slice(0, 10);
}

// ── Called from transactionEngine after every successful purchase ────
export async function processStreakUpdate(userId, amount) {
  try {
    if (Number(amount) < MIN_PURCHASE_AMOUNT) return;

    const today     = getTodayWAT();
    const yesterday = getYesterdayWAT();

    let streak = await Streak.findOne({ user: userId });

    if (!streak) {
      streak = new Streak({ user: userId });
    }

    // Already counted today — skip
    if (streak.last_purchase_date === today) return;

    // Consecutive day — increment
    if (streak.last_purchase_date === yesterday) {
      streak.current_streak += 1;
    } else {
      // Missed a day — reset
      streak.current_streak = 1;
    }

    streak.last_purchase_date = today;

    // Update longest streak
    if (streak.current_streak > streak.longest_streak) {
      streak.longest_streak = streak.current_streak;
    }

    // Streak completed
    if (streak.current_streak >= STREAK_TARGET) {
      streak.pending_rewards     += 1;
      streak.streak_completed_count += 1;
      streak.current_streak      = 0; // reset for next streak
      logger.info("streak.completed", `User ${userId} completed a streak`);
    }

    await streak.save();

    // Return streak info so purchase controllers can include it in response
    return {
      streakDay:     streak.current_streak,
      streakComplete: streak.current_streak === 0 && streak.pending_rewards > 0,
      pendingRewards: streak.pending_rewards,
    };
  } catch (err) {
    logger.error("streak.processUpdate", err);
    return null;
  }
}

// ── GET /api/streak ──────────────────────────────────────────────────
export const getStreak = async (req, res) => {
  try {
    const streak = await Streak.findOne({ user: req.user.id }).lean();

    if (!streak) {
      return res.status(200).json({
        current_streak:        0,
        longest_streak:        0,
        pending_rewards:       0,
        streak_completed_count: 0,
        last_purchase_date:    null,
        streak_target:         STREAK_TARGET,
        min_purchase_amount:   MIN_PURCHASE_AMOUNT,
      });
    }

    // Check if streak is still active (didn't miss yesterday)
    const yesterday     = getYesterdayWAT();
    const today         = getTodayWAT();
    const lastDate      = streak.last_purchase_date;
    const streakActive  = lastDate === today || lastDate === yesterday;

    return res.status(200).json({
      current_streak:         streakActive ? streak.current_streak : 0,
      longest_streak:         streak.longest_streak,
      pending_rewards:        streak.pending_rewards,
      streak_completed_count: streak.streak_completed_count,
      last_purchase_date:     streak.last_purchase_date,
      streak_target:          STREAK_TARGET,
      min_purchase_amount:    MIN_PURCHASE_AMOUNT,
      purchased_today:        lastDate === today,
    });
  } catch (err) {
    logger.error("streak.getStreak", err);
    return res.status(500).json({ message: "Server error" });
  }
};

// ── POST /api/streak/claim ───────────────────────────────────────────
export const claimStreakReward = async (req, res) => {
  try {
    const userId = req.user.id;
    const { network, phoneNumber } = req.body;

    if (!network || !phoneNumber) {
      return res.status(400).json({ message: "Network and phone number are required." });
    }

    const networkKey = network.toLowerCase();
    if (!STREAK_REWARD[networkKey]) {
      return res.status(400).json({ message: "Invalid network. Choose MTN, Airtel or Glo." });
    }

    if (!/^0[7-9][0-1]\d{8}$/.test(phoneNumber)) {
      return res.status(400).json({ message: "Invalid Nigerian phone number." });
    }

    // Check pending rewards
    const streak = await Streak.findOne({ user: userId });
    if (!streak || streak.pending_rewards < 1) {
      return res.status(400).json({ message: "No pending streak rewards to claim." });
    }

    const serviceId = STREAK_REWARD[networkKey];

    // Deliver free data via Inlomax
    let providerResult;
    try {
      const streakRef = `streak-${Date.now()}-${Math.random().toString(36).slice(2,8)}`;
      providerResult = await purchaseData(serviceId, phoneNumber, streakRef);
    } catch (err) {
      logger.error("streak.claimReward.provider", err);
      return res.status(500).json({ message: "Failed to deliver reward. Please try again." });
    }

    if (providerResult.status === "failed") {
      return res.status(500).json({ message: "Reward delivery failed. Please try again." });
    }

    // Deduct pending reward
    streak.pending_rewards -= 1;
    await streak.save();

    // Create purchase record (amount = 0, user not charged)
    await Purchase.create({
      user:          userId,
      serviceType:   "data",
      status:        providerResult.status,
      reference:     providerResult.providerReference,
      amount:        0,
      amountDebited: 0,
      phone:         phoneNumber,
      planId:        serviceId,
      message:       "Streak reward — free 300MB",
      responseData:  providerResult.raw || {},
      refundApplied: false,
    }).catch(e => logger.error("streak.claimReward.purchaseRecord", e));

    logger.info("streak.claimed", `User ${userId} claimed 300MB on ${networkKey} → ${phoneNumber}`);

    return res.status(200).json({
      message: `🎉 Free 300MB delivered to ${phoneNumber}!`,
      network: networkKey,
      phone:   phoneNumber,
      status:  providerResult.status,
    });
  } catch (err) {
    logger.error("streak.claimReward", err);
    return res.status(500).json({ message: "Server error." });
  }
};
