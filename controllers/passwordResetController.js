import crypto from "crypto";
import bcrypt from "bcryptjs";
import User from "../models/UserDb.js";
import OTP from "../models/OTP.js";
import { sendOtpEmail } from "../services/emailService.js";

// ── POST /api/auth/forgot-password ───────────────────────────
// Sends OTP to user's email
export const forgotPassword = async (req, res) => {
  const { email } = req.body;

  if (!email) {
    return res.status(400).json({ message: "Email is required" });
  }

  try {
    const user = await User.findOne({ email: email.toLowerCase() });

    // Always return success even if user not found (security best practice)
    if (!user) {
      return res.status(200).json({ message: "If this email exists, an OTP has been sent." });
    }

    // Delete any existing OTPs for this email
    await OTP.deleteMany({ email: email.toLowerCase() });

    // Generate 6-digit OTP
    const otp = crypto.randomInt(100000, 999999).toString();

    // Hash OTP before storing
    const hashedOtp = await bcrypt.hash(otp, 10);

    // Store in DB — expires in 10 minutes
    await OTP.create({
      email: email.toLowerCase(),
      otp: hashedOtp,
      expiresAt: new Date(Date.now() + 10 * 60 * 1000),
    });

    // Send email
    await sendOtpEmail({
      to: email,
      firstName: user.firstName,
      otp,
    });

    res.status(200).json({ message: "OTP sent to your email address." });
  } catch (err) {
    console.error("forgotPassword error:", err);
    res.status(500).json({ message: "Failed to send OTP. Please try again." });
  }
};

// ── POST /api/auth/verify-otp ────────────────────────────────
// Verifies OTP is correct and not expired
export const verifyOtp = async (req, res) => {
  const { email, otp } = req.body;

  if (!email || !otp) {
    return res.status(400).json({ message: "Email and OTP are required" });
  }

  try {
    const record = await OTP.findOne({
      email: email.toLowerCase(),
      used: false,
      expiresAt: { $gt: new Date() },
    });

    if (!record) {
      return res.status(400).json({ message: "OTP is invalid or has expired." });
    }

    const isMatch = await bcrypt.compare(otp, record.otp);
    if (!isMatch) {
      return res.status(400).json({ message: "Incorrect OTP. Please try again." });
    }

    // Mark as used
    record.used = true;
    await record.save();

    // Issue a short-lived reset token (so frontend can proceed to reset step)
    const resetToken = crypto.randomBytes(32).toString("hex");
    const hashedToken = await bcrypt.hash(resetToken, 10);

    // Reuse OTP record slot to store reset token for 15 minutes
    await OTP.create({
      email: email.toLowerCase(),
      otp: hashedToken,
      expiresAt: new Date(Date.now() + 15 * 60 * 1000),
      used: false,
    });

    res.status(200).json({
      message: "OTP verified.",
      resetToken, // send back to frontend, frontend sends it on reset
    });
  } catch (err) {
    console.error("verifyOtp error:", err);
    res.status(500).json({ message: "Something went wrong." });
  }
};

// ── POST /api/auth/reset-password ────────────────────────────
// Resets password using verified reset token
export const resetPassword = async (req, res) => {
  const { email, resetToken, newPassword } = req.body;

  if (!email || !resetToken || !newPassword) {
    return res.status(400).json({ message: "All fields are required." });
  }

  if (newPassword.length < 6) {
    return res.status(400).json({ message: "Password must be at least 6 characters." });
  }

  try {
    const record = await OTP.findOne({
      email: email.toLowerCase(),
      used: false,
      expiresAt: { $gt: new Date() },
    });

    if (!record) {
      return res.status(400).json({ message: "Reset session expired. Please start over." });
    }

    const isMatch = await bcrypt.compare(resetToken, record.otp);
    if (!isMatch) {
      return res.status(400).json({ message: "Invalid reset token." });
    }

    // Hash new password
    const hashedPassword = await bcrypt.hash(newPassword, 10);

    // Update user password
    await User.findOneAndUpdate(
      { email: email.toLowerCase() },
      { password: hashedPassword }
    );

    // Clean up token
    await OTP.deleteMany({ email: email.toLowerCase() });

    res.status(200).json({ message: "Password reset successfully. You can now log in." });
  } catch (err) {
    console.error("resetPassword error:", err);
    res.status(500).json({ message: "Something went wrong." });
  }
};
