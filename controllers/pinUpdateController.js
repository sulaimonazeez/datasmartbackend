import bcrypt from "bcryptjs";
import pinSchemas from "../models/PinModel.js";
import { sendPinLockedEmail } from "../services/emailService.js";

const MAX_FAILED_ATTEMPTS = 3;

export const PinUpdate = async (req, res) => {
  try {
    const { oldPin, newPin } = req.body;

    if (!req.user?.id) {
      return res.status(401).json({ message: "Unauthorized Token" });
    }

    // Format validation
    if (!oldPin || !newPin) {
      return res.status(400).json({ message: "Both PINs are required." });
    }
    if (!/^\d{4}$/.test(String(oldPin)) || !/^\d{4}$/.test(String(newPin))) {
      return res.status(400).json({ message: "PINs must be exactly 4 digits." });
    }
    if (String(oldPin) === String(newPin)) {
      return res.status(400).json({ message: "New PIN must be different from your current PIN." });
    }

    const record = await pinSchemas.findOne({ user: req.user.id });
    if (!record) {
      return res.status(404).json({ message: "No PIN found. Please set up a PIN first." });
    }

    // Check lockout BEFORE comparing the PIN
    if (record.isLocked) {
      return res.status(423).json({
        code: "PIN_LOCKED",
        message: "Your PIN is locked after too many wrong attempts. Check your email to reset it.",
      });
    }

    const matches = await bcrypt.compare(String(oldPin), record.pinHash);

    if (!matches) {
      record.failedAttempts = (record.failedAttempts || 0) + 1;

      if (record.failedAttempts >= MAX_FAILED_ATTEMPTS) {
        record.isLocked = true;
        record.lockedAt = new Date();
        await record.save();

        sendPinLockedEmail({
          to: req.user.email,
          firstName: req.user.firstName,
        }).catch((err) =>
          console.error("[PIN] Failed to send lock email:", err.message)
        );

        return res.status(423).json({
          code: "PIN_LOCKED",
          message: "Too many wrong attempts. Your PIN is now locked — check your email to reset it.",
        });
      }

      await record.save();
      const remaining = MAX_FAILED_ATTEMPTS - record.failedAttempts;
      return res.status(401).json({
        message: `Incorrect current PIN. ${remaining} attempt${remaining === 1 ? "" : "s"} remaining.`,
        attemptsRemaining: remaining,
      });
    }

    // Correct PIN — reset attempts and update hash
    record.pinHash = await bcrypt.hash(String(newPin), 10);
    record.failedAttempts = 0;
    await record.save();

    return res.status(200).json({ message: "PIN updated successfully." });
  } catch (err) {
    console.error("[PIN] PinUpdate error:", err);
    return res.status(500).json({ message: "Something went wrong. Please try again." });
  }
};