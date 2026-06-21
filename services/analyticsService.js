// services/analyticsService.js
//
// User Analytics Dashboard. Pure read layer — no new persistent
// state, just aggregation pipelines over the existing Purchase/User
// collections. Every function here is safe to call as often as
// needed; nothing here writes anything.
//
// Note on "active users": the Notification Center's audience segment
// "active" (see resolveAudienceQuery in NotificationEngine.js) means
// `isActive: true` — i.e. the account hasn't been deactivated. That's
// an eligibility flag for marketing sends. Here, "active users" means
// something different and more useful for a dashboard: users who
// actually transacted in the recent window. Both are valid uses of
// the word "active" for their own context — flagged here so it's not
// confused with the notification segment.

import mongoose from "mongoose";
import Purchase from "../models/PurchaseSchema.js";

const SERVICE_TYPES = ["data", "airtime", "cable", "electricity"];

// ── Shared helpers ──────────────────────────────────────────────
function toObjectId(id) {
  return new mongoose.Types.ObjectId(id);
}

// Builds a zero-filled array of the last N month buckets, in
// Africa/Lagos-local "YYYY-MM" form, oldest first — so a chart never
// has gaps just because a month had zero transactions.
function lastNMonths(n) {
  const months = [];
  const now = new Date();
  for (let i = n - 1; i >= 0; i--) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    months.push(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`);
  }
  return months;
}

// Same idea but day buckets, "YYYY-MM-DD", oldest first.
function lastNDays(n) {
  const days = [];
  const now = new Date();
  for (let i = n - 1; i >= 0; i--) {
    const d = new Date(now);
    d.setDate(d.getDate() - i);
    days.push(d.toISOString().slice(0, 10));
  }
  return days;
}

// ═══════════════════════════════════════════════════════════
// USER-SIDE
// ═══════════════════════════════════════════════════════════

// ── Total spending + status breakdown + service-type breakdown ──
export async function getUserSpendingSummary(userId) {
  const uid = toObjectId(userId);

  const [totals, statusBreakdown, serviceBreakdown] = await Promise.all([
    Purchase.aggregate([
      { $match: { user: uid, status: "success" } },
      { $group: { _id: null, totalSpent: { $sum: "$amount" }, transactionCount: { $sum: 1 } } },
    ]),
    Purchase.aggregate([
      { $match: { user: uid } },
      { $group: { _id: "$status", count: { $sum: 1 } } },
    ]),
    Purchase.aggregate([
      { $match: { user: uid, status: "success" } },
      { $group: { _id: "$serviceType", totalSpent: { $sum: "$amount" }, count: { $sum: 1 } } },
    ]),
  ]);

  const byStatus = { success: 0, failed: 0, pending: 0 };
  for (const row of statusBreakdown) byStatus[row._id] = row.count;

  const byServiceType = {};
  for (const type of SERVICE_TYPES) byServiceType[type] = { totalSpent: 0, count: 0 };
  for (const row of serviceBreakdown) {
    byServiceType[row._id] = { totalSpent: row.totalSpent, count: row.count };
  }

  return {
    totalSpent: totals[0]?.totalSpent || 0,
    successfulTransactions: totals[0]?.transactionCount || 0,
    totalTransactions: byStatus.success + byStatus.failed + byStatus.pending,
    byStatus,
    byServiceType,
  };
}

// ── Monthly spending chart (last N months, zero-filled) ──────────
export async function getUserMonthlySpending(userId, months = 6) {
  const uid = toObjectId(userId);
  const since = new Date();
  since.setMonth(since.getMonth() - (months - 1));
  since.setDate(1);
  since.setHours(0, 0, 0, 0);

  const rows = await Purchase.aggregate([
    { $match: { user: uid, status: "success", createdAt: { $gte: since } } },
    {
      $group: {
        _id: { $dateToString: { format: "%Y-%m", date: "$createdAt", timezone: "Africa/Lagos" } },
        totalSpent: { $sum: "$amount" },
        count: { $sum: 1 },
      },
    },
  ]);

  const byMonth = Object.fromEntries(rows.map((r) => [r._id, r]));
  return lastNMonths(months).map((month) => ({
    month,
    totalSpent: byMonth[month]?.totalSpent || 0,
    count: byMonth[month]?.count || 0,
  }));
}

// ═══════════════════════════════════════════════════════════
// ADMIN-SIDE
// ═══════════════════════════════════════════════════════════

// ── Total revenue overview ──────────────────────────────────────
export async function getAdminRevenueOverview({ from, to } = {}) {
  const match = { status: "success" };
  if (from || to) {
    match.createdAt = {};
    if (from) match.createdAt.$gte = new Date(from);
    if (to) match.createdAt.$lte = new Date(to);
  }

  const [revenue, allStatusCounts, byServiceType] = await Promise.all([
    Purchase.aggregate([
      { $match: match },
      { $group: { _id: null, totalRevenue: { $sum: "$amount" }, successCount: { $sum: 1 } } },
    ]),
    Purchase.aggregate([
      { $match: from || to ? { createdAt: match.createdAt } : {} },
      { $group: { _id: "$status", count: { $sum: 1 } } },
    ]),
    Purchase.aggregate([
      { $match: match },
      { $group: { _id: "$serviceType", totalRevenue: { $sum: "$amount" }, count: { $sum: 1 } } },
    ]),
  ]);

  const statusCounts = { success: 0, failed: 0, pending: 0 };
  for (const row of allStatusCounts) statusCounts[row._id] = row.count;
  const totalAttempts = statusCounts.success + statusCounts.failed + statusCounts.pending;

  return {
    totalRevenue: revenue[0]?.totalRevenue || 0,
    successfulTransactions: revenue[0]?.successCount || 0,
    totalTransactionAttempts: totalAttempts,
    successRate: totalAttempts ? +((statusCounts.success / totalAttempts) * 100).toFixed(1) : 0,
    byServiceType: Object.fromEntries(
      byServiceType.map((r) => [r._id, { totalRevenue: r.totalRevenue, count: r.count }])
    ),
  };
}

// ── Daily transaction volume (last N days, zero-filled) ──────────
export async function getDailyTransactionVolume(days = 30) {
  const since = new Date();
  since.setDate(since.getDate() - (days - 1));
  since.setHours(0, 0, 0, 0);

  const rows = await Purchase.aggregate([
    { $match: { createdAt: { $gte: since } } },
    {
      $group: {
        _id: { $dateToString: { format: "%Y-%m-%d", date: "$createdAt", timezone: "Africa/Lagos" } },
        count: { $sum: 1 },
        successCount: { $sum: { $cond: [{ $eq: ["$status", "success"] }, 1, 0] } },
        revenue: { $sum: { $cond: [{ $eq: ["$status", "success"] }, "$amount", 0] } },
      },
    },
  ]);

  const byDay = Object.fromEntries(rows.map((r) => [r._id, r]));
  return lastNDays(days).map((date) => ({
    date,
    count: byDay[date]?.count || 0,
    successCount: byDay[date]?.successCount || 0,
    revenue: byDay[date]?.revenue || 0,
  }));
}

// ── Active users count (transacted in the last N days) ────────────
// See the file-level note above re: this vs the Notification
// Center's `isActive` flag — deliberately a different definition.
export async function getActiveUsersCount(days = 30) {
  const since = new Date();
  since.setDate(since.getDate() - days);

  const activeUserIds = await Purchase.distinct("user", {
    status: "success",
    createdAt: { $gte: since },
  });

  return { activeUsers: activeUserIds.length, windowDays: days };
}

// ── Top users by spending ──────────────────────────────────────
export async function getTopUsersBySpending({ limit = 10, from, to } = {}) {
  const match = { status: "success" };
  if (from || to) {
    match.createdAt = {};
    if (from) match.createdAt.$gte = new Date(from);
    if (to) match.createdAt.$lte = new Date(to);
  }

  return Purchase.aggregate([
    { $match: match },
    { $group: { _id: "$user", totalSpent: { $sum: "$amount" }, transactionCount: { $sum: 1 } } },
    { $sort: { totalSpent: -1 } },
    { $limit: limit },
    {
      $lookup: {
        from: "users",
        localField: "_id",
        foreignField: "_id",
        as: "user",
      },
    },
    { $unwind: "$user" },
    {
      $project: {
        _id: 0,
        userId: "$_id",
        firstName: "$user.firstName",
        lastName: "$user.lastName",
        email: "$user.email",
        totalSpent: 1,
        transactionCount: 1,
      },
    },
  ]);
}
