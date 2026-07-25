import { sendSupportMessageEmail } from "../services/emailService.js";

export async function sendSupportMessage(req, res) {
  try {
    const { message, userEmail, userName, userPhone } = req.body;

    if (!message || !message.trim()) {
      return res.status(400).json({ success: false, error: "Message is required" });
    }

    if (message.trim().length < 5) {
      return res.status(400).json({ success: false, error: "Message is too short" });
    }

    const email = req.user?.email || userEmail || null;
    const name  = `${req.user?.firstName || ""} ${req.user?.lastName || ""}`.trim() || userName || null;
    const phone = req.user?.phoneNumber || userPhone || null;

    await sendSupportMessageEmail({
      message: message.trim(),
      userEmail: email,
      userName: name,
      userPhone: phone,
    });

    return res.status(200).json({ success: true, message: "Message sent successfully" });
  } catch (err) {
    console.error("sendSupportMessage error:", err);
    return res.status(500).json({ success: false, error: "Failed to send message" });
  }
}
