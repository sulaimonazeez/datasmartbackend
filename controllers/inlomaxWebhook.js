import PurchaseSchema from "../models/PurchaseSchema.js";
import { NotificationEngine } from "../services/notification/NotificationEngine.js";

const INLOMAX_API_KEY = process.env.INLOMAX_API_KEY;

export const inlomaxWebhook = async (req, res) => {
  try {
    // ── Bug 2 fix: verify request is from Inlomax ──────────────────
    const apiKey = req.headers["x-api-key"] || req.headers["authorization"]?.replace("Bearer ", "");
    if (!apiKey || apiKey !== INLOMAX_API_KEY) {
      console.warn("[INLOMAX WEBHOOK] Unauthorized request from:", req.ip);
      return res.status(401).json({ message: "Unauthorized" });
    }

    const payload = req.body;
    const reference = payload?.data?.reference || payload?.reference;

    if (!reference) {
      return res.status(400).json({ message: "Missing reference" });
    }

    // Normalize status
    let status = "pending";
    if (payload.status === "success") status = "success";
    if (payload.status === "error" || payload.status === "failed") status = "failed";

    const message = payload.message || payload?.data?.message || "Request Submitted";

    // ── Bug 1 fix: UPDATE existing record, don't create a new one ──
    const purchase = await PurchaseSchema.findOneAndUpdate(
      { reference },
      {
        status,
        message,
        responseData: payload?.data || {},
      },
      { new: true }
    );

    if (!purchase) {
      // Reference not found — log and return 200 so Inlomax doesn't retry
      console.warn("[INLOMAX WEBHOOK] No purchase found for reference:", reference);
      return res.status(200).json({ message: "Reference not found but acknowledged" });
    }

    // ── Notify user of final status ────────────────────────────────
    if (status === "success" || status === "failed") {
      const label = purchase.serviceType === "data" ? "Data purchase" :
                    purchase.serviceType === "airtime" ? "Airtime purchase" :
                    purchase.serviceType === "cable" ? "Cable subscription" : "Transaction";

      NotificationEngine.send({
        userId:  purchase.user,
        type:    status === "success" ? "transaction_success" : "transaction_failed",
        title:   status === "success" ? `${label} successful` : `${label} failed`,
        message: status === "success"
          ? `Your ${label.toLowerCase()} of ₦${purchase.amount?.toLocaleString()} was successful.`
          : `Your ${label.toLowerCase()} of ₦${purchase.amount?.toLocaleString()} failed. ${message}`,
        data: { purchaseId: purchase._id, reference },
      }).catch((e) => console.error("[INLOMAX WEBHOOK] Notification error:", e.message));
    }

    console.log(`[INLOMAX WEBHOOK] Updated purchase ${reference} → ${status}`);
    return res.status(200).json({ message: "Event received" });
  } catch (error) {
    console.error("[INLOMAX WEBHOOK] Error:", error.message);
    return res.status(500).json({ message: "Error occurred" });
  }
};
