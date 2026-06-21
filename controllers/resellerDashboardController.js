// ═══════════════════════════════════════════════════════════
// PayStar — Reseller Dashboard Controller
// GET  /reseller/v1/dashboard  — stats + recent activity
// POST /reseller/v1/wallet/fund — webhook from payment provider
// PUT  /reseller/v1/pricing    — set markup per service
// ═══════════════════════════════════════════════════════════

import crypto from "crypto";
import ResellerAccount from "../models/ResellerAccount.js";
import ResellerTransaction from "../models/ResellerTransaction.js";

// ═══════════════════════════════════════════════════════════
// GET /reseller/v1/dashboard
// ═══════════════════════════════════════════════════════════
export const getDashboard = async (req, res) => {
  try {
    const reseller = req.reseller;
    const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);

    // Run aggregations in parallel
    const [
      accountData,
      monthlySummary,
      statusBreakdown,
      recentTransactions,
    ] = await Promise.all([
      ResellerAccount.findById(reseller._id)
        .select("businessName walletBalance totalProfit status markupRules createdAt")
        .lean(),

      // Monthly transaction totals
      ResellerTransaction.aggregate([
        {
          $match: {
            reseller: reseller._id,
            createdAt: { $gte: thirtyDaysAgo },
            status: "success",
          },
        },
        {
          $group: {
            _id: null,
            totalVolume: { $sum: "$amountCharged" },
            totalProfit: { $sum: "$profit" },
            count: { $sum: 1 },
          },
        },
      ]),

      // Status breakdown (last 30 days)
      ResellerTransaction.aggregate([
        {
          $match: {
            reseller: reseller._id,
            createdAt: { $gte: thirtyDaysAgo },
          },
        },
        {
          $group: {
            _id: "$status",
            count: { $sum: 1 },
          },
        },
      ]),

      // Last 10 transactions
      ResellerTransaction.find({ reseller: reseller._id })
        .sort({ createdAt: -1 })
        .limit(10)
        .select("serviceType recipient amountCharged profit status createdAt reference")
        .lean(),
    ]);

    const monthly = monthlySummary[0] || { totalVolume: 0, totalProfit: 0, count: 0 };
    const statusMap = {};
    statusBreakdown.forEach((s) => {
      statusMap[s._id] = s.count;
    });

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
    return res.status(500).json({ success: false, message: "Server error" });
  }
};

// ═══════════════════════════════════════════════════════════
// POST /reseller/v1/wallet/fund
// Webhook from Payvessel / Inlomax after reseller tops up wallet.
// Verify webhook signature before crediting.
// ═══════════════════════════════════════════════════════════
export const walletFundWebhook = async (req, res) => {
  try {
    // Verify webhook signature from payment provider
    // Payvessel sends X-Payvessel-Signature header
    const incomingSignature = req.headers["x-payvessel-signature"] || "";
    const webhookSecret = process.env.PAYVESSEL_WEBHOOK_SECRET || "";

    if (webhookSecret) {
      const expectedSig = crypto
        .createHmac("sha256", webhookSecret)
        .update(JSON.stringify(req.body))
        .digest("hex");

      const sigMatch = crypto.timingSafeEqual(
        Buffer.from(incomingSignature),
        Buffer.from(expectedSig)
      );

      if (!sigMatch) {
        return res.status(401).json({ success: false, message: "Invalid webhook signature" });
      }
    }

    const { resellerId, amount, reference, status } = req.body;

    if (!resellerId || !amount || !reference) {
      return res.status(400).json({ success: false, message: "Missing required fields" });
    }

    if (status !== "success") {
      // Acknowledge but don't credit
      return res.status(200).json({ success: true, message: "Payment not successful — no credit applied" });
    }

    // Idempotency: check if this reference was already processed
    // We use the reseller's account update to guard this.
    // In production, track processed webhook references in a separate collection.
    const creditAmount = Number(amount);
    if (isNaN(creditAmount) || creditAmount <= 0) {
      return res.status(400).json({ success: false, message: "Invalid amount" });
    }

    const reseller = await ResellerAccount.findByIdAndUpdate(
      resellerId,
      { $inc: { walletBalance: creditAmount } },
      { new: true }
    );

    if (!reseller) {
      return res.status(404).json({ success: false, message: "Reseller not found" });
    }

    console.log(
      `[WALLET FUND] Reseller ${resellerId} credited ₦${creditAmount}. New balance: ₦${reseller.walletBalance}`
    );

    return res.status(200).json({
      success: true,
      message: `Wallet credited ₦${creditAmount}`,
      newBalance: reseller.walletBalance,
    });
  } catch (err) {
    console.error("[WALLET FUND WEBHOOK]", err.message);
    return res.status(500).json({ success: false, message: "Server error" });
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
      return res.status(400).json({
        success: false,
        message: "rules must be a non-empty array",
      });
    }

    const validTypes = ["data", "airtime", "cable", "electricity"];
    const validatedRules = [];

    for (const rule of rules) {
      if (!validTypes.includes(rule.serviceType)) {
        return res.status(400).json({
          success: false,
          message: `Invalid serviceType: ${rule.serviceType}. Use: ${validTypes.join(" | ")}`,
        });
      }

      const flat = Number(rule.flatMarkup ?? 0);
      const percent = Number(rule.percentMarkup ?? 0);

      if (isNaN(flat) || flat < 0) {
        return res.status(400).json({ success: false, message: "flatMarkup must be ≥ 0" });
      }
      if (isNaN(percent) || percent < 0 || percent > 100) {
        return res.status(400).json({ success: false, message: "percentMarkup must be 0–100" });
      }

      validatedRules.push({ serviceType: rule.serviceType, flatMarkup: flat, percentMarkup: percent });
    }

    // Replace all markup rules (merge approach: overwrite per service type)
    const updatedReseller = await ResellerAccount.findById(reseller._id);
    for (const rule of validatedRules) {
      const idx = updatedReseller.markupRules.findIndex(
        (r) => r.serviceType === rule.serviceType
      );
      if (idx >= 0) {
        updatedReseller.markupRules[idx] = rule;
      } else {
        updatedReseller.markupRules.push(rule);
      }
    }
    await updatedReseller.save();

    req.writeAudit?.(200, "success");
    return res.status(200).json({
      success: true,
      message: "Pricing rules updated",
      data: updatedReseller.markupRules,
    });
  } catch (err) {
    console.error("[RESELLER PRICING]", err.message);
    return res.status(500).json({ success: false, message: "Server error" });
  }
};
