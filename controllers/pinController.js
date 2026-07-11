import bcrypt from "bcryptjs";
import crypto from "crypto";
import pinSchemas from "../models/PinModel.js";
import PinVerificationToken from "../models/PinVerificationToken.js";
import { sendPinLockedEmail } from "../services/emailService.js";

const PIN_TOKEN_TTL_MS = 90 * 1000;

// Wrong PIN entries allowed before the PIN is locked.
const MAX_FAILED_ATTEMPTS = 3;

export const verifyController = async (req, res) => {
  try {
    const { pin } = req.body;
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Pragma", "no-cache");
    res.setHeader("Expires", "0");

    if (!pin) {
      return res.status(400).json({ valid: false, message: "PIN required" });
    }

    const record = await pinSchemas.findOne({ user: req.user.id });
    if (!record) {
      return res.status(200).json({ valid: false, message: "PIN not set up" });
    }

    // Already locked from a previous session.
    if (record.isLocked) {
      return res.status(423).json({
        valid: false,
        code: "PIN_LOCKED",
        message:
          "Your transaction PIN is locked after too many wrong attempts. Check your email for instructions to reset it, or go to Profile > Reset PIN.",
      });
    }

    const match = await bcrypt.compare(String(pin), record.pinHash);

    if (!match) {
      record.failedAttempts = (record.failedAttempts || 0) + 1;

      if (record.failedAttempts >= MAX_FAILED_ATTEMPTS) {
        record.isLocked = true;
        record.lockedAt = new Date();
        await record.save();

        sendPinLockedEmail({ to: req.user.email, firstName: req.user.firstName }).catch((err) =>
          console.error("[PIN] Failed to send lock notification email:", err.message)
        );

        return res.status(423).json({
          valid: false,
          code: "PIN_LOCKED",
          message:
            "Too many wrong attempts. Your transaction PIN is now locked for your security — check your email for instructions to reset it.",
        });
      }

      await record.save();
      const remaining = MAX_FAILED_ATTEMPTS - record.failedAttempts;
      return res.status(200).json({
        valid: false,
        attemptsRemaining: remaining,
        message: `Incorrect PIN. ${remaining} attempt${remaining === 1 ? "" : "s"} remaining before it's locked.`,
      });
    }

    // Correct PIN — clear any prior failed attempts.
    if (record.failedAttempts > 0) {
      record.failedAttempts = 0;
      await record.save();
    }

    const token = crypto.randomBytes(32).toString("hex");
    await PinVerificationToken.create({
      user: req.user.id,
      token,
      expiresAt: new Date(Date.now() + PIN_TOKEN_TTL_MS),
    });

    return res.status(200).json({ valid: true, pinToken: token });
  } catch (error) {
    console.error("[PIN] verifyController error:", error.message);
    return res.status(500).json({ valid: false, message: "Error Occured" });
  }
};