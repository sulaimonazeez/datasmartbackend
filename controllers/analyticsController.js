// controllers/analyticsController.js
import { getUserSpendingSummary, getUserMonthlySpending } from "../services/analyticsService.js";

// ── GET /api/analytics/summary ───────────────────────────────
// Total spending, transaction status breakdown, data-vs-airtime-vs-
// cable-vs-electricity breakdown — all scoped to req.user.id.
export const getMySummary = async (req, res) => {
  try {
    const summary = await getUserSpendingSummary(req.user.id);
    res.status(200).json(summary);
  } catch (err) {
    console.error("Analytics summary error:", err.message);
    res.status(500).json({ message: "Failed to load spending summary" });
  }
};

// ── GET /api/analytics/monthly?months=6 ──────────────────────
export const getMyMonthlySpending = async (req, res) => {
  try {
    const months = Math.min(24, Math.max(1, parseInt(req.query.months) || 6));
    const data = await getUserMonthlySpending(req.user.id, months);
    res.status(200).json({ months: data });
  } catch (err) {
    console.error("Analytics monthly error:", err.message);
    res.status(500).json({ message: "Failed to load monthly spending" });
  }
};
