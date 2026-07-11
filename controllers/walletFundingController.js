// controllers/walletFundingController.js
import WalletFunding from "../models/WalletFunding.js";

// ── GET /api/wallet/funding-history — owner-only ────────────────
// WalletFunding.user is stored as a String (the user's ObjectId cast
// to string by the webhook — see model comment vs. actual webhook
// code mismatch), not a proper ObjectId ref like other models. Must
// match against String(req.user.id), not req.user.id directly.
export const getFundingHistory = async (req, res) => {
  try {
    const userId = String(req.user.id);

    const page  = parseInt(req.query.page) || 1;
    const limit = parseInt(req.query.limit) || 20;
    const skip  = (page - 1) * limit;

    const fundings = await WalletFunding.find({ user: userId })
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit)
      .lean();

    const total = await WalletFunding.countDocuments({ user: userId });

    return res.status(200).json({
      success: true,
      page,
      limit,
      total,
      fundings,
    });
  } catch (error) {
    console.error("Fetch funding history error:", error);
    return res.status(500).json({
      success: false,
      message: "Server error fetching funding history",
    });
  }
};