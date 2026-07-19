// admin/transactionsAdminController.js
import Purchase from "../models/PurchaseSchema.js";

const ALL_STATUSES = ["pending", "processing", "reconciling", "success", "failed", "reversed"];

// Fields an admin is allowed to change via the edit modal. Amount,
// reference, user, and idempotencyKey are intentionally NOT editable
// here — those are financial/identity fields where a blind edit could
// desync your ledger or create an unauditable discrepancy. If a real
// amount adjustment is ever needed, that should be a deliberate
// refund/adjustment action with its own audit trail, not a generic
// field edit box.
const EDITABLE_FIELDS = ["status", "message", "refundApplied"];

const flattenCustomer = (t) => ({
  ...t,
  customer: t.user
    ? {
        id: t.user._id,
        name: `${t.user.firstName || ""} ${t.user.lastName || ""}`.trim(),
        email: t.user.email,
        phone: t.user.phoneNumber,
      }
    : null,
});

export const getAllTransactions = async (req, res) => {
  try {
    const page = parseInt(req.query.page) || 1;
    const limit = Math.min(100, parseInt(req.query.limit) || 20);
    const skip = (page - 1) * limit;

    const requested = req.query.status
      ? req.query.status.split(",").map((s) => s.trim())
      : ALL_STATUSES;
    const statusFilter = requested.filter((s) => ALL_STATUSES.includes(s));

    const filter = { status: { $in: statusFilter.length ? statusFilter : ALL_STATUSES } };

    const transactions = await Purchase.find(filter)
      .populate("user", "firstName lastName email phoneNumber")
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit)
      .lean();

    const total = await Purchase.countDocuments(filter);

    const mapped = transactions.map((t) => {
      const flat = flattenCustomer(t);
      return {
        id: flat._id,
        reference: flat.reference,
        status: flat.status,
        serviceType: flat.serviceType,
        amount: flat.amount,
        amountDebited: flat.amountDebited,
        phone: flat.phone,
        message: flat.message,
        refundApplied: flat.refundApplied,
        createdAt: flat.createdAt,
        customer: flat.customer,
      };
    });

    return res.status(200).json({ success: true, page, limit, total, transactions: mapped });
  } catch (error) {
    console.error("Admin transactions list error:", error);
    return res.status(500).json({ success: false, message: "Server error fetching transactions" });
  }
};

export const getTransactionById = async (req, res) => {
  try {
    const { id } = req.params;
    const t = await Purchase.findById(id).populate("user", "firstName lastName email phoneNumber").lean();

    if (!t) {
      return res.status(404).json({ success: false, message: "Transaction not found" });
    }

    return res.status(200).json({ success: true, transaction: flattenCustomer(t) });
  } catch (error) {
    console.error("Admin transaction lookup error:", error);
    return res.status(500).json({ success: false, message: "Server error fetching transaction" });
  }
};

export const updateTransaction = async (req, res) => {
  try {
    const { id } = req.params;

    if (req.body.status && !ALL_STATUSES.includes(req.body.status)) {
      return res.status(400).json({
        success: false,
        message: `Invalid status. Must be one of: ${ALL_STATUSES.join(", ")}`,
      });
    }

    const update = {};
    for (const field of EDITABLE_FIELDS) {
      if (req.body[field] !== undefined) update[field] = req.body[field];
    }

    if (Object.keys(update).length === 0) {
      return res.status(400).json({
        success: false,
        message: `No editable fields provided. Editable fields are: ${EDITABLE_FIELDS.join(", ")}`,
      });
    }

    const updated = await Purchase.findByIdAndUpdate(id, update, {
      new: true,
      runValidators: true,
    }).populate("user", "firstName lastName email phoneNumber");

    if (!updated) {
      return res.status(404).json({ success: false, message: "Transaction not found" });
    }

    return res.status(200).json({
      success: true,
      message: "Transaction updated successfully",
      transaction: flattenCustomer(updated.toObject()),
    });
  } catch (error) {
    console.error("Admin transaction update error:", error);
    return res.status(500).json({ success: false, message: "Server error updating transaction" });
  }
};
