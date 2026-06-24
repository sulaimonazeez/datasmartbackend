// ═══════════════════════════════════════════════════════════
// PayStar — Admin Reseller Controller
// Super-admin endpoints for managing resellers.
// All routes protected by existing JWT + admin role middleware.
// ═══════════════════════════════════════════════════════════

import ResellerAccount from "../models/ResellerAccount.js";
import ResellerTransaction from "../models/ResellerTransaction.js";
import ResellerAuditLog from "../models/ResellerAuditLog.js";

// ═══════════════════════════════════════════════════════════
// GET /admin/resellers
// Query: ?page=1&limit=20&status=pending
// ═══════════════════════════════════════════════════════════
export const listResellers = async (req, res) => {
  try {
    const page = Math.max(1, parseInt(req.query.page) || 1);
    const limit = Math.min(100, parseInt(req.query.limit) || 20);
    const skip = (page - 1) * limit;

    const filter = {};
    if (req.query.status) filter.status = req.query.status;
    if (req.query.search) {
      const search = new RegExp(req.query.search, "i");
      filter.$or = [{ businessName: search }, { email: search }, { ownerName: search }];
    }

    const [resellers, total] = await Promise.all([
      ResellerAccount.find(filter)
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit)
        .select("-__v")
        .lean(),
      ResellerAccount.countDocuments(filter),
    ]);

    return res.status(200).json({
      success: true,
      data: resellers,
      pagination: { page, limit, total, pages: Math.ceil(total / limit) },
    });
  } catch (err) {
    console.error("[ADMIN LIST RESELLERS]", err.message);
    return res.status(500).json({ success: false, message: "Server error" });
  }
};

// ═══════════════════════════════════════════════════════════
// GET /admin/resellers/:id
// ═══════════════════════════════════════════════════════════
export const getResellerById = async (req, res) => {
  try {
    const reseller = await ResellerAccount.findById(req.params.id).select("-__v").lean();
    if (!reseller) {
      return res.status(404).json({ success: false, message: "Reseller not found" });
    }

    // Quick stats summary
    const [stats] = await ResellerTransaction.aggregate([
      { $match: { reseller: reseller._id } },
      {
        $group: {
          _id: null,
          totalTransactions: { $sum: 1 },
          successCount: { $sum: { $cond: [{ $eq: ["$status", "success"] }, 1, 0] } },
          failedCount: { $sum: { $cond: [{ $eq: ["$status", "failed"] }, 1, 0] } },
          totalVolume: {
            $sum: { $cond: [{ $eq: ["$status", "success"] }, "$amountCharged", 0] },
          },
          totalProfit: {
            $sum: { $cond: [{ $eq: ["$status", "success"] }, "$profit", 0] },
          },
        },
      },
    ]);

    return res.status(200).json({
      success: true,
      data: {
        ...reseller,
        stats: stats || {
          totalTransactions: 0,
          successCount: 0,
          failedCount: 0,
          totalVolume: 0,
          totalProfit: 0,
        },
      },
    });
  } catch (err) {
    console.error("[ADMIN GET RESELLER]", err.message);
    return res.status(500).json({ success: false, message: "Server error" });
  }
};

// ═══════════════════════════════════════════════════════════
// PUT /admin/resellers/:id/status
// Body: { status: "active" | "suspended" | "blocked", note? }
// ═══════════════════════════════════════════════════════════
export const updateResellerStatus = async (req, res) => {
  try {
    const { status, note } = req.body;
    const validStatuses = ["active", "suspended", "blocked", "pending"];

    if (!validStatuses.includes(status)) {
      return res.status(400).json({
        success: false,
        message: `Invalid status. Use: ${validStatuses.join(" | ")}`,
      });
    }

    const updateData = { status };
    if (note) updateData.adminNote = note;
    if (status === "active") {
      updateData.approvedAt = new Date();
      updateData.approvedBy = req.user?.id || null;
    }

    const reseller = await ResellerAccount.findByIdAndUpdate(
      req.params.id,
      updateData,
      { new: true }
    );

    if (!reseller) {
      return res.status(404).json({ success: false, message: "Reseller not found" });
    }

    console.log(
      `[ADMIN] Reseller ${reseller.businessName} status → ${status} by admin ${req.user?.id}`
    );

    return res.status(200).json({
      success: true,
      message: `Reseller ${status === "active" ? "approved and activated" : status}`,
      data: { id: reseller._id, status: reseller.status, businessName: reseller.businessName },
    });
  } catch (err) {
    console.error("[ADMIN UPDATE STATUS]", err.message);
    return res.status(500).json({ success: false, message: "Server error" });
  }
};

// ═══════════════════════════════════════════════════════════
// GET /admin/resellers/:id/transactions
// View all transactions for a specific reseller
// ═══════════════════════════════════════════════════════════
export const getResellerTransactions = async (req, res) => {
  try {
    const reseller = await ResellerAccount.findById(req.params.id).lean();
    if (!reseller) {
      return res.status(404).json({ success: false, message: "Reseller not found" });
    }

    const page = Math.max(1, parseInt(req.query.page) || 1);
    const limit = Math.min(100, parseInt(req.query.limit) || 20);
    const skip = (page - 1) * limit;

    const filter = { reseller: reseller._id };
    if (req.query.status) filter.status = req.query.status;
    if (req.query.serviceType) filter.serviceType = req.query.serviceType;

    const [transactions, total] = await Promise.all([
      ResellerTransaction.find(filter)
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit)
        .lean(),
      ResellerTransaction.countDocuments(filter),
    ]);

    return res.status(200).json({
      success: true,
      reseller: { id: reseller._id, businessName: reseller.businessName },
      data: transactions,
      pagination: { page, limit, total, pages: Math.ceil(total / limit) },
    });
  } catch (err) {
    console.error("[ADMIN RESELLER TRANSACTIONS]", err.message);
    return res.status(500).json({ success: false, message: "Server error" });
  }
};

// ═══════════════════════════════════════════════════════════
// GET /admin/resellers/:id/audit-logs
// Review all API request logs for a reseller
// ═══════════════════════════════════════════════════════════
export const getResellerAuditLogs = async (req, res) => {
  try {
    const page = Math.max(1, parseInt(req.query.page) || 1);
    const limit = Math.min(200, parseInt(req.query.limit) || 50);
    const skip = (page - 1) * limit;

    const [logs, total] = await Promise.all([
      ResellerAuditLog.find({ reseller: req.params.id })
        .sort({ loggedAt: -1 })
        .skip(skip)
        .limit(limit)
        .lean(),
      ResellerAuditLog.countDocuments({ reseller: req.params.id }),
    ]);

    return res.status(200).json({
      success: true,
      data: logs,
      pagination: { page, limit, total, pages: Math.ceil(total / limit) },
    });
  } catch (err) {
    console.error("[ADMIN AUDIT LOGS]", err.message);
    return res.status(500).json({ success: false, message: "Server error" });
  }
};

// ═══════════════════════════════════════════════════════════
// POST /admin/resellers/:id/wallet/adjust
// Manually credit or debit reseller wallet (admin-only)
// Body: { amount, type: "credit"|"debit", reason }
//
// Previously this read reseller.walletBalance, computed a delta in app
// code, then called .save() — a read-then-write race that could lose an
// update if it overlapped with a reseller's own purchase debit or
// another admin adjustment. Also the only record of who/what/why was a
// console.log line, which is ephemeral on Vercel and not queryable.
//
// Now: a single atomic $inc (with a $gte balance filter on debits, so
// insufficient-balance is enforced by the same operation that would
// otherwise overdraw it, not a separate stale read), and a permanent
// ResellerAuditLog entry recording the admin, the delta, the reason, and
// the before/after balance.
// ═══════════════════════════════════════════════════════════
export const adjustResellerWallet = async (req, res) => {
  try {
    const { amount, type, reason } = req.body;

    if (!["credit", "debit"].includes(type)) {
      return res.status(400).json({ success: false, message: "type must be 'credit' or 'debit'" });
    }

    const value = Number(amount);
    if (isNaN(value) || value <= 0) {
      return res.status(400).json({ success: false, message: "amount must be a positive number" });
    }

    const before = await ResellerAccount.findById(req.params.id).select("walletBalance businessName").lean();
    if (!before) {
      return res.status(404).json({ success: false, message: "Reseller not found" });
    }

    const delta = type === "credit" ? value : -value;
    const filter =
      type === "credit"
        ? { _id: req.params.id }
        : { _id: req.params.id, walletBalance: { $gte: value } }; // atomic sufficiency check on debit

    const updated = await ResellerAccount.findOneAndUpdate(
      filter,
      { $inc: { walletBalance: delta } },
      { new: true }
    );

    if (!updated) {
      // Only reachable on debit: balance was insufficient AT WRITE TIME,
      // re-checked atomically rather than from the stale `before` read.
      return res.status(400).json({
        success: false,
        message: "Debit amount exceeds wallet balance",
        currentBalance: before.walletBalance,
      });
    }

    await ResellerAuditLog.create({
      reseller: updated._id,
      action: `ADMIN_WALLET_${type.toUpperCase()}`,
      ipAddress: req.ip || "unknown",
      statusCode: 200,
      outcome: "success",
      requestSummary: {
        adminId: req.user?.id || null,
        type,
        amount: value,
        reason: reason || null,
        balanceBefore: before.walletBalance,
        balanceAfter: updated.walletBalance,
      },
    });

    console.log(
      `[ADMIN WALLET ADJUST] ${type} ₦${value} on ${updated.businessName} by admin ${req.user?.id}. New balance: ₦${updated.walletBalance}. Reason: ${reason || "N/A"}`
    );

    return res.status(200).json({
      success: true,
      message: `Wallet ${type}ed ₦${value}`,
      newBalance: updated.walletBalance,
    });
  } catch (err) {
    console.error("[ADMIN WALLET ADJUST]", err.message);
    return res.status(500).json({ success: false, message: "Server error" });
  }
};
