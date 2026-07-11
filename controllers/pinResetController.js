// controllers/pinResetController.js
//
// Lets a user recover from a locked PIN WITHOUT any auto-unlock timer —
// the only way back in is proving ownership of the account's registered
// email, exactly like the existing password-reset flow (authController.js).

import bcrypt from "bcryptjs";
import crypto from "crypto";
import pinSchemas from "../models/PinModel.js";
import PinResetToken from "../models/PinResetToken.js";
import { sendPinResetOtpEmail, sendPinResetSuccessEmail } from "../services/emailService.js";

// ── POST /api/pin/reset/request ──────────────────────────────────────
export const requestPinReset = async (req, res) => {
  try {
    if (!req.user?.id || !req.user?.email) {
      return res.status(401).json({ message: "Unauthorized" });
    }

    await PinResetToken.deleteMany({ user: req.user.id });

    const otp = crypto.randomInt(100000, 999999).toString();
    const hashedOtp = await bcrypt.hash(otp, 10);

    await PinResetToken.create({
      user: req.user.id,
      otp: hashedOtp,
      expiresAt: new Date(Date.now() + 10 * 60 * 1000),
    });

    await sendPinResetOtpEmail({ to: req.user.email, firstName: req.user.firstName, otp });

    return res.status(200).json({ message: "A code has been sent to your registered email." });
  } catch (err) {
    console.error("requestPinReset error:", err);
    return res.status(500).json({ message: "Something went wrong. Please try again." });
  }
};

// ── POST /api/pin/reset/confirm ──────────────────────────────────────
// Body: { otp, newPin }
export const confirmPinResetAndSetNewPin = async (req, res) => {
  try {
    if (!req.user?.id) {
      return res.status(401).json({ message: "Unauthorized" });
    }

    const { otp, newPin } = req.body;
    if (!otp || !newPin) {
      return res.status(400).json({ message: "Code and new PIN are required" });
    }
    if (String(newPin).length !== 4 || !/^\d{4}$/.test(String(newPin))) {
      return res.status(422).json({ message: "PIN must be exactly 4 digits" });
    }

    const token = await PinResetToken.findOne({ user: req.user.id, used: false });
    if (!token) {
      return res.status(400).json({ message: "Code expired or invalid. Request a new one." });
    }
    if (new Date() > token.expiresAt) {
      await PinResetToken.deleteOne({ _id: token._id });
      return res.status(400).json({ message: "Code has expired. Request a new one." });
    }

    const isMatch = await bcrypt.compare(String(otp), token.otp);
    if (!isMatch) {
      return res.status(400).json({ message: "Incorrect code. Please try again." });
    }

    token.used = true;
    await token.save();

    const newPinHash = await bcrypt.hash(String(newPin), 10);
    const pinRecord = await pinSchemas.findOneAndUpdate(
      { user: req.user.id },
      {
        pinHash: newPinHash,
        isLocked: false,
        failedAttempts: 0,
        $unset: { lockedAt: "" },
      },
      { new: true }
    );

    if (!pinRecord) {
      return res.status(404).json({ message: "No PIN found for this account. Use PIN setup instead." });
    }

    await PinResetToken.deleteMany({ user: req.user.id });

    sendPinResetSuccessEmail({ to: req.user.email, firstName: req.user.firstName }).catch((err) =>
      console.error("[PIN] Failed to send reset-success email:", err.message)
    );

    return res.status(200).json({ message: "PIN reset successfully. You can now use your new PIN." });
  } catch (err) {
    console.error("confirmPinResetAndSetNewPin error:", err);
    return res.status(500).json({ message: "Something went wrong. Please try again." });
  }
};