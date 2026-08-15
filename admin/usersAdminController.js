import User from "../models/UserDb.js";
import Balance from "../models/Balance.js";
import BalanceAdjustmentLog from "../models/BalanceAdjustmentLog.js";

const flattenUser = (u, balanceMap) => {
  const bal = balanceMap.get(String(u._id));
  return {
    id: u._id,
    name: `${u.firstName || ""} ${u.lastName || ""}`.trim(),
    email: u.email,
    phone: u.phoneNumber,
    role: u.role,
    isActive: u.isActive,
    balance: bal?.balance ?? 0,
    commission: bal?.commission ?? 0,
    createdAt: u.createdAt,
  };
};

export const getAllUsers = async (req, res) => {
  try {
    const page = parseInt(req.query.page) || 1;
    const limit = Math.min(100, parseInt(req.query.limit) || 20);
    const skip = (page - 1) * limit;
    const q = (req.query.q || "").trim();

    const filter = q
      ? {
          $or: [
            { firstName: { $regex: q, $options: "i" } },
            { lastName: { $regex: q, $options: "i" } },
            { email: { $regex: q, $options: "i" } },
            { phoneNumber: { $regex: q, $options: "i" } },
          ],
        }
      : {};

    const [users, total] = await Promise.all([
      User.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
      User.countDocuments(filter),
    ]);

    const balances = await Balance.find({ user: { $in: users.map((u) => u._id) } }).lean();
    const balanceMap = new Map(balances.map((b) => [String(b.user), b]));

    return res.status(200).json({
      success: true,
      page,
      limit,
      total,
      users: users.map((u) => flattenUser(u, balanceMap)),
    });
  } catch (error) {
    console.error("Admin users list error:", error);
    return res.status(500).json({ success: false, message: "Server error fetching users" });
  }
};

export const getUserById = async (req, res) => {
  try {
    const { id } = req.params;
    const user = await User.findById(id).lean();
    if (!user) return res.status(404).json({ success: false, message: "User not found" });

    const balance = await Balance.findOne({ user: id }).lean();
    const balanceMap = new Map(balance ? [[String(id), balance]] : []);

    const recentAdjustments = await BalanceAdjustmentLog.find({ user: id })
      .sort({ createdAt: -1 })
      .limit(10)
      .lean();

    return res.status(200).json({
      success: true,
      user: flattenUser(user, balanceMap),
      recentAdjustments,
    });
  } catch (error) {
    console.error("Admin user lookup error:", error);
    return res.status(500).json({ success: false, message: "Server error fetching user" });
  }
};

// POST /admin/users/:id/balance-adjustment
// Body: { amount: number (signed), reason: string }
// Atomic + race-safe: the $gte guard on debit prevents a balance from
// ever going negative even under concurrent requests, without needing
// a separate read-then-write step (that read-then-write pattern was
// exactly the race condition found in the reseller wallet adjustment).
export const adjustBalance = async (req, res) => {
  try {
    const { id } = req.params;
    const { amount, reason } = req.body;

    if (typeof amount !== "number" || amount === 0 || !Number.isFinite(amount)) {
      return res.status(400).json({ success: false, message: "amount must be a non-zero number" });
    }
    if (!reason || !reason.trim()) {
      return res.status(400).json({ success: false, message: "reason is required" });
    }

    const filter = amount < 0 ? { user: id, balance: { $gte: -amount } } : { user: id };

    const before = await Balance.findOne({ user: id }).lean();
    if (!before) return res.status(404).json({ success: false, message: "No balance record for this user" });

    const updated = await Balance.findOneAndUpdate(
      filter,
      { $inc: { balance: amount } },
      { new: true }
    );

    if (!updated) {
      return res.status(409).json({
        success: false,
        message: "Adjustment rejected — insufficient balance for this debit (possibly changed concurrently)",
      });
    }

    await BalanceAdjustmentLog.create({
      user: id,
      admin: req.user.id,
      amount,
      reason: reason.trim(),
      balanceBefore: before.balance,
      balanceAfter: updated.balance,
    });

    return res.status(200).json({
      success: true,
      message: "Balance adjusted successfully",
      balance: updated.balance,
      commission: updated.commission,
    });
  } catch (error) {
    console.error("Admin balance adjustment error:", error);
    return res.status(500).json({ success: false, message: "Server error adjusting balance" });
  }
};

// POST /admin/users/:id/ban
// Body: { reason?: string } — reason is logged server-side only (console),
// not stored, since the User schema has no field for it.
export const banUser = async (req, res) => {
  try {
    const { id } = req.params;
    const { reason } = req.body || {};

    const updated = await User.findByIdAndUpdate(id, { isActive: false }, { new: true }).lean();
    if (!updated) return res.status(404).json({ success: false, message: "User not found" });

    console.log(`[ADMIN BAN] ${req.user.id} banned user ${id}. Reason: ${reason || "not provided"}`);

    return res.status(200).json({ success: true, message: "User banned", user: flattenUser(updated, new Map()) });
  } catch (error) {
    console.error("Admin ban user error:", error);
    return res.status(500).json({ success: false, message: "Server error banning user" });
  }
};

// POST /admin/users/:id/unban
export const unbanUser = async (req, res) => {
  try {
    const { id } = req.params;

    const updated = await User.findByIdAndUpdate(id, { isActive: true }, { new: true }).lean();
    if (!updated) return res.status(404).json({ success: false, message: "User not found" });

    console.log(`[ADMIN UNBAN] ${req.user.id} unbanned user ${id}.`);

    return res.status(200).json({ success: true, message: "User unbanned", user: flattenUser(updated, new Map()) });
  } catch (error) {
    console.error("Admin unban user error:", error);
    return res.status(500).json({ success: false, message: "Server error unbanning user" });
  }
};
