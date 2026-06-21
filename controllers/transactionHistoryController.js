import PurchaseSchema from "../models/PurchaseSchema.js";

export const getUserTransactions = async (req, res) => {
  try {
    const userId = req.user.id;

    // Pagination
    const page = parseInt(req.query.page) || 1;
    const limit = parseInt(req.query.limit) || 20;
    const skip = (page - 1) * limit;

    const transactions = await PurchaseSchema.find({ user: userId })
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit);

    const total = await PurchaseSchema.countDocuments({ user: userId });

    const mappedTransactions = transactions.map((t) => ({
      ...t.toObject(),

      // Clean + future-safe amount
      amount:
        t.amount ||
        t.responseData?.amount ||
        t.responseData?.transactionAmount ||
        t.responseData?.data?.amount ||
        0,

      // Ensure status always exists
      status: t.status || "success",
    }));

    return res.status(200).json({
      success: true,
      page,
      limit,
      total,
      transactions: mappedTransactions,
    });

  } catch (error) {
    console.error("Fetch Transactions Error:", error);
    return res.status(500).json({
      success: false,
      message: "Server error fetching transactions",
    });
  }
};