// ═══════════════════════════════════════════════════════════
// PayStar — Reseller Dashboard Controller
// GET /reseller/v1/dashboard — stats + recent activity
// PUT /reseller/v1/pricing  — set markup per service
//
// REMOVED: walletFundWebhook(). It was never wired into any route, but
// it accepted a client-supplied resellerId + amount with no idempotency
// check, and skipped signature verification whenever the webhook secret
// env var was unset. One accidental route wire-up away from being an
// unauthenticated wallet-credit endpoint. The real, hardened wallet
// webhook lives in resellerWebhookController.js — that's the only one
// that should ever exist.
// ═══════════════════════════════════════════════════════════

import ResellerAccount from "../models/ResellerAccount.js";
import ResellerTransaction from "../models/ResellerTransaction.js";
import ResellerAuditLog from "../models/ResellerAuditLog.js";

// ═══════════════════════════════════════════════════════════
// GET /reseller/v1/dashboard
// ═══════════════════════════════════════════════════════════
export const getDashboard = async (req, res) => {
  try {
    const reseller = req.reseller;
    const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);

    const [accountData, monthlySummary, statusBreakdown, recentTransactions] = await Promise.all([
      ResellerAccount.findById(reseller._id)
        .select("businessName walletBalance totalProfit status markupRules createdAt")
        .lean(),

      ResellerTransaction.aggregate([
        { $match: { reseller: reseller._id, createdAt: { $gte: thirtyDaysAgo }, status: "success" } },
        { $group: { _id: null, totalVolume: { $sum: "$amountCharged" }, totalProfit: { $sum: "$profit" }, count: { $sum: 1 } } },
      ]),

      ResellerTransaction.aggregate([
        { $match: { reseller: reseller._id, createdAt: { $gte: thirtyDaysAgo } } },
        { $group: { _id: "$status", count: { $sum: 1 } } },
      ]),

      ResellerTransaction.find({ reseller: reseller._id })
        .sort({ createdAt: -1 })
        .limit(10)
        .select("serviceType recipient amountCharged profit status createdAt reference")
        .lean(),
    ]);

    const monthly = monthlySummary[0] || { totalVolume: 0, totalProfit: 0, count: 0 };
    const statusMap = {};
    statusBreakdown.forEach((s) => { statusMap[s._id] = s.count; });

    req.writeAudit?.(200, "success");
    return res.status(200).json({
      success: true,
      data: {
        account: {
          businessName: accountData.businessName,
          status: accountData.status,
          walletBalance: accountData.walletBalance,
          totalProfit: accountData.totalProfit,
          currency: "NGN",
          memberSince: accountData.createdAt,
        },
        last30Days: {
          transactionCount: monthly.count,
          totalVolume: monthly.totalVolume,
          totalProfit: monthly.totalProfit,
          successCount: statusMap.success || 0,
          failedCount: statusMap.failed || 0,
          pendingCount: statusMap.pending || 0,
        },
        pricingRules: accountData.markupRules,
        recentTransactions,
      },
    });
  } catch (err) {
    console.error("[RESELLER DASHBOARD]", err.message);
    return res.status(500).json({ success: false, message: "Server error", error: { code: "SERVER_ERROR" } });
  }
};

// ═══════════════════════════════════════════════════════════
// PUT /reseller/v1/pricing
// Body: { rules: [{ serviceType, flatMarkup, percentMarkup }] }
// ═══════════════════════════════════════════════════════════
export const updatePricing = async (req, res) => {
  try {
    const { rules } = req.body;
    const reseller = req.reseller;

    if (!Array.isArray(rules) || rules.length === 0) {
      return res.status(400).json({ success: false, message: "rules must be a non-empty array", error: { code: "BAD_REQUEST" } });
    }

    const validTypes = ["data", "airtime", "cable", "electricity"];
    const validatedRules = [];

    for (const rule of rules) {
      if (!validTypes.includes(rule.serviceType)) {
        return res.status(400).json({
          success: false,
          message: `Invalid serviceType: ${rule.serviceType}. Use: ${validTypes.join(" | ")}`,
          error: { code: "BAD_REQUEST" },
        });
      }
      const flat = Number(rule.flatMarkup ?? 0);
      const percent = Number(rule.percentMarkup ?? 0);
      if (isNaN(flat) || flat < 0) {
        return res.status(400).json({ success: false, message: "flatMarkup must be \u2265 0", error: { code: "BAD_REQUEST" } });
      }
      if (isNaN(percent) || percent < 0 || percent > 100) {
        return res.status(400).json({ success: false, message: "percentMarkup must be 0\u2013100", error: { code: "BAD_REQUEST" } });
      }
      validatedRules.push({ serviceType: rule.serviceType, flatMarkup: flat, percentMarkup: percent });
    }

    const updatedReseller = await ResellerAccount.findById(reseller._id);
    for (const rule of validatedRules) {
      const idx = updatedReseller.markupRules.findIndex((r) => r.serviceType === rule.serviceType);
      if (idx >= 0) updatedReseller.markupRules[idx] = rule;
      else updatedReseller.markupRules.push(rule);
    }
    await updatedReseller.save();

    ResellerAuditLog.create({
      reseller: reseller._id,
      action: `${req.method} ${req.path}`,
      ipAddress: req.ip || "unknown",
      statusCode: 200,
      outcome: "success",
      requestSummary: { rules: validatedRules },
    }).catch((e) => console.error("[AUDIT LOG ERROR]", e.message));

    req.writeAudit?.(200, "success");
    return res.status(200).json({ success: true, message: "Pricing rules updated", data: updatedReseller.markupRules });
  } catch (err) {
    console.error("[RESELLER PRICING]", err.message);
    return res.status(500).json({ success: false, message: "Server error", error: { code: "SERVER_ERROR" } });
  }
};
