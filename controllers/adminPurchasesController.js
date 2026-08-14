// controllers/adminPurchasesController.js
//
// Dedicated backend for the admin Purchases dashboard — separate from the
// generic /model/:model browser because that one loads the ENTIRE
// collection into the browser with no filtering done server-side. This
// endpoint does pagination, search, and status/service filtering in the
// database via one aggregation pipeline, and also joins in the customer's
// name/email/phone (from User) and their CURRENT live wallet balance
// (from Balance) — neither of which exist on the Purchase document
// itself, so the raw generic table could never show them.
//
// NOTE: assumes Mongoose's default collection name pluralization (User
// model -> "users" collection, Balance model -> "balances" collection).
// If your models override this with an explicit `collection` option,
// update the $lookup `from` fields below to match.

import Purchase from "../models/PurchaseSchema.js";

const NEEDS_REVIEW_REGEX = "NEEDS MANUAL REVIEW";

export async function getPurchasesDashboard(req, res) {
  try {
    const page = Math.max(1, parseInt(req.query.page) || 1);
    const limit = Math.min(100, Math.max(1, parseInt(req.query.limit) || 25));
    const skip = (page - 1) * limit;
    const { status, serviceType, search, needsReview } = req.query;

    const match = {};
    if (status) match.status = status;
    if (serviceType) match.serviceType = serviceType;
    if (needsReview === "true") match.message = { $regex: NEEDS_REVIEW_REGEX, $options: "i" };

    const pipeline = [
      { $match: match },
      {
        $lookup: {
          from: "users",
          localField: "user",
          foreignField: "_id",
          as: "userInfo",
        },
      },
      { $unwind: { path: "$userInfo", preserveNullAndEmptyArrays: true } },
      {
        $lookup: {
          from: "balances",
          localField: "user",
          foreignField: "user",
          as: "balanceInfo",
        },
      },
      { $unwind: { path: "$balanceInfo", preserveNullAndEmptyArrays: true } },
    ];

    if (search) {
      pipeline.push({
        $match: {
          $or: [
            { reference: { $regex: search, $options: "i" } },
            { message: { $regex: search, $options: "i" } },
            { phone: { $regex: search, $options: "i" } },
            { "userInfo.email": { $regex: search, $options: "i" } },
            { "userInfo.firstName": { $regex: search, $options: "i" } },
            { "userInfo.lastName": { $regex: search, $options: "i" } },
            { "userInfo.phoneNumber": { $regex: search, $options: "i" } },
          ],
        },
      });
    }

    pipeline.push({
      $facet: {
        data: [
          { $sort: { createdAt: -1 } },
          { $skip: skip },
          { $limit: limit },
          {
            $project: {
              reference: 1,
              serviceType: 1,
              status: 1,
              amount: 1,
              balanceBefore: 1,
              balanceAfter: 1,
              message: 1,
              phone: 1,
              refundApplied: 1,
              createdAt: 1,
              updatedAt: 1,
              customerName: {
                $trim: {
                  input: { $concat: [{ $ifNull: ["$userInfo.firstName", ""] }, " ", { $ifNull: ["$userInfo.lastName", ""] }] },
                },
              },
              customerEmail: "$userInfo.email",
              customerPhone: "$userInfo.phoneNumber",
              currentBalance: "$balanceInfo.balance",
            },
          },
        ],
        totalCount: [{ $count: "count" }],
        stats: [
          {
            $group: {
              _id: null,
              totalTransactions: { $sum: 1 },
              totalVolume: { $sum: { $cond: [{ $eq: ["$status", "success"] }, "$amount", 0] } },
              totalRefunded: { $sum: { $cond: ["$refundApplied", "$amount", 0] } },
              successCount: { $sum: { $cond: [{ $eq: ["$status", "success"] }, 1, 0] } },
              pendingCount: {
                $sum: { $cond: [{ $in: ["$status", ["pending", "processing", "reconciling"]] }, 1, 0] },
              },
              failedCount: { $sum: { $cond: [{ $eq: ["$status", "failed"] }, 1, 0] } },
              needsReviewCount: {
                $sum: {
                  $cond: [
                    { $regexMatch: { input: { $ifNull: ["$message", ""] }, regex: NEEDS_REVIEW_REGEX, options: "i" } },
                    1,
                    0,
                  ],
                },
              },
            },
          },
        ],
      },
    });

    const [result] = await Purchase.aggregate(pipeline);

    const data = result?.data || [];
    const total = result?.totalCount?.[0]?.count || 0;
    const rawStats = result?.stats?.[0] || {};
    const stats = {
      totalTransactions: rawStats.totalTransactions || 0,
      totalVolume: rawStats.totalVolume || 0,
      totalRefunded: rawStats.totalRefunded || 0,
      successCount: rawStats.successCount || 0,
      pendingCount: rawStats.pendingCount || 0,
      failedCount: rawStats.failedCount || 0,
      needsReviewCount: rawStats.needsReviewCount || 0,
    };

    res.json({
      success: true,
      data,
      pagination: { page, limit, total, totalPages: Math.ceil(total / limit) || 1 },
      stats,
    });
  } catch (err) {
    console.error("[admin purchases dashboard] Error:", err);
    res.status(500).json({ success: false, message: err.message });
  }
}

// Purpose-built update endpoint — only allows editing the fields that
// actually make sense to edit from this dashboard (status, message,
// refundApplied), unlike the generic /model/:model/:id route which
// accepts any field including ones that shouldn't be hand-edited
// (reference, idempotencyKey, etc).
export async function updatePurchaseRecord(req, res) {
  try {
    const { id } = req.params;
    const allowedFields = ["status", "message", "refundApplied"];
    const updates = {};
    for (const key of allowedFields) {
      if (key in req.body) updates[key] = req.body[key];
    }
    if (Object.keys(updates).length === 0) {
      return res.status(400).json({ success: false, message: "No editable fields provided" });
    }

    const updated = await Purchase.findByIdAndUpdate(id, updates, { new: true });
    if (!updated) return res.status(404).json({ success: false, message: "Purchase not found" });
    res.json({ success: true, data: updated });
  } catch (err) {
    console.error("[admin purchases update] Error:", err);
    res.status(500).json({ success: false, message: err.message });
  }
}
