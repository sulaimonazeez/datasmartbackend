// admin/analyticsAdminController.js
import * as analyticsService from "../services/analyticsService.js";

// ── GET /admin/analytics/revenue?from=&to= ───────────────────
export const getRevenueOverview = async (req, res) => {
  try {
    const overview = await analyticsService.getAdminRevenueOverview({
      from: req.query.from,
      to: req.query.to,
    });
    res.status(200).json(overview);
  } catch (err) {
    console.error("Admin analytics revenue error:", err.message);
    res.status(500).json({ message: "Failed to load revenue overview" });
  }
};

// ── GET /admin/analytics/daily-volume?days=30 ────────────────
export const getDailyVolume = async (req, res) => {
  try {
    const days = Math.min(90, Math.max(1, parseInt(req.query.days) || 30));
    const volume = await analyticsService.getDailyTransactionVolume(days);
    res.status(200).json({ days: volume });
  } catch (err) {
    console.error("Admin analytics daily-volume error:", err.message);
    res.status(500).json({ message: "Failed to load daily transaction volume" });
  }
};

// ── GET /admin/analytics/active-users?days=30 ────────────────
export const getActiveUsers = async (req, res) => {
  try {
    const days = Math.min(365, Math.max(1, parseInt(req.query.days) || 30));
    const result = await analyticsService.getActiveUsersCount(days);
    res.status(200).json(result);
  } catch (err) {
    console.error("Admin analytics active-users error:", err.message);
    res.status(500).json({ message: "Failed to load active users count" });
  }
};

// ── GET /admin/analytics/top-spenders?limit=10&from=&to= ─────
export const getTopSpenders = async (req, res) => {
  try {
    const limit = Math.min(100, Math.max(1, parseInt(req.query.limit) || 10));
    const topUsers = await analyticsService.getTopUsersBySpending({
      limit,
      from: req.query.from,
      to: req.query.to,
    });
    res.status(200).json({ topUsers });
  } catch (err) {
    console.error("Admin analytics top-spenders error:", err.message);
    res.status(500).json({ message: "Failed to load top spenders" });
  }
};
