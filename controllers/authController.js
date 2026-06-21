import jwt from "jsonwebtoken";
import bcrypt from "bcryptjs";
import crypto from "crypto";
import User from "../models/UserDb.js";
import OtpToken from "../models/OtpToken.js";
import { sendOtpEmail } from "../services/emailService.js";
import { notifyPasswordChanged } from "../services/securityService.js";

// ── Check Auth ────────────────────────────────────────────────
export const checkAuth = async (req, res) => {
  try {
    let token = null;

    const authHeader = req.headers["authorization"];
    if (authHeader && authHeader.startsWith("Bearer ")) {
      token = authHeader.split(" ")[1];
    }

    if (!token) {
      token = req.cookies?.access_token;
    }

    if (!token) {
      return res.status(401).json({ message: "Not authenticated" });
    }

    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    const user = await User.findById(decoded.id).select("-password");
    if (!user) return res.status(401).json({ message: "User not found" });

    res.status(200).json({ user });
  } catch (err) {
    console.error("checkAuth error:", err.message);
    res.status(401).json({ message: "Invalid or expired token" });
  }
};

// ── Forgot Password ───────────────────────────────────────────
export const forgotPassword = async (req, res) => {
  const { email } = req.body;
  if (!email) return res.status(400).json({ message: "Email is required" });

  try {
    const user = await User.findOne({ email: email.toLowerCase() });

    if (!user) {
      return res.status(200).json({ message: "If that email exists, an OTP has been sent." });
    }

    await OtpToken.deleteMany({ user: user._id });

    const otp = crypto.randomInt(100000, 999999).toString();
    const expiresAt = new Date(Date.now() + 10 * 60 * 1000);
    const hashedOtp = await bcrypt.hash(otp, 10);

    await OtpToken.create({ user: user._id, otp: hashedOtp, expiresAt });
    await sendOtpEmail({ to: user.email, firstName: user.firstName, otp });

    res.status(200).json({ message: "If that email exists, an OTP has been sent." });
  } catch (err) {
    console.error("forgotPassword error:", err);
    res.status(500).json({ message: "Something went wrong. Please try again." });
  }
};

// ── Verify OTP ────────────────────────────────────────────────
export const verifyOtp = async (req, res) => {
  const { email, otp } = req.body;
  if (!email || !otp) return res.status(400).json({ message: "Email and OTP are required" });

  try {
    const user = await User.findOne({ email: email.toLowerCase() });
    if (!user) return res.status(400).json({ message: "Invalid OTP" });

    const token = await OtpToken.findOne({ user: user._id, used: false });
    if (!token) return res.status(400).json({ message: "OTP expired or invalid. Request a new one." });

    if (new Date() > token.expiresAt) {
      await OtpToken.deleteOne({ _id: token._id });
      return res.status(400).json({ message: "OTP has expired. Request a new one." });
    }

    const isMatch = await bcrypt.compare(otp, token.otp);
    if (!isMatch) return res.status(400).json({ message: "Invalid OTP. Please try again." });

    const resetToken = crypto.randomBytes(32).toString("hex");
    const hashedReset = await bcrypt.hash(resetToken, 10);

    token.otp = hashedReset;
    token.expiresAt = new Date(Date.now() + 15 * 60 * 1000);
    await token.save();

    res.status(200).json({ message: "OTP verified", resetToken });
  } catch (err) {
    console.error("verifyOtp error:", err);
    res.status(500).json({ message: "Something went wrong. Please try again." });
  }
};

// ── Reset Password ────────────────────────────────────────────
export const resetPassword = async (req, res) => {
  const { email, resetToken, newPassword } = req.body;
  if (!email || !resetToken || !newPassword) {
    return res.status(400).json({ message: "All fields are required" });
  }

  if (newPassword.length < 6) {
    return res.status(400).json({ message: "Password must be at least 6 characters" });
  }

  try {
    const user = await User.findOne({ email: email.toLowerCase() });
    if (!user) return res.status(400).json({ message: "Invalid request" });

    const token = await OtpToken.findOne({ user: user._id, used: false });
    if (!token) return res.status(400).json({ message: "Reset session expired. Start again." });

    if (new Date() > token.expiresAt) {
      await OtpToken.deleteOne({ _id: token._id });
      return res.status(400).json({ message: "Reset session expired. Start again." });
    }

    const isMatch = await bcrypt.compare(resetToken, token.otp);
    if (!isMatch) return res.status(400).json({ message: "Invalid reset token" });

    const hashed = await bcrypt.hash(newPassword, 10);
    await User.findByIdAndUpdate(user._id, { password: hashed });
    await OtpToken.deleteMany({ user: user._id });

    // ── Security: notify of password change (fire-and-forget, never
    // blocks the response — the password is already changed by here) ──
    notifyPasswordChanged({ userId: user._id, ip: req.ip || null }).catch((err) =>
      console.error("[security] notifyPasswordChanged failed:", err.message)
    );

    res.status(200).json({ message: "Password reset successfully" });
  } catch (err) {
    console.error("resetPassword error:", err);
    res.status(500).json({ message: "Something went wrong. Please try again." });
  }
};