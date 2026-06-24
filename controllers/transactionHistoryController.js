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
// ── GET /api/transaction/:id/status ───────────────────────────
// Lightweight status poll for a single transaction.
// Used by the frontend when a transaction returns HTTP 202 (pending/processing)
// and the user needs to know the outcome without polling the full list.
// Returns only the fields needed to show a status update — not the full doc.
export const getTransactionStatus = async (req, res) => {
  try {
    const { id } = req.params;
    const userId = req.user.id;

    const tx = await PurchaseSchema.findOne({ _id: id, user: userId })
      .select("status message reference amount serviceType createdAt refundApplied")
      .lean();

    if (!tx) {
      return res.status(404).json({
        success: false,
        message: "Transaction not found",
      });
    }

    return res.status(200).json({
      success: true,
      data: {
        id: tx._id,
        status: tx.status,
        message: tx.message,
        reference: tx.reference,
        amount: tx.amount,
        serviceType: tx.serviceType,
        refundApplied: tx.refundApplied,
        createdAt: tx.createdAt,
      },
    });
  } catch (error) {
    console.error("Transaction status error:", error);
    return res.status(500).json({
      success: false,
      message: "Server error fetching transaction status",
    });
  }
};
