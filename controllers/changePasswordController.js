// controllers/changePasswordController.js
import bcrypt from "bcryptjs";
import User from "../models/UserDb.js";
import { notifyPasswordChanged } from "../services/securityService.js";

const MAX_FAILED_ATTEMPTS = 5;
const failedAttempts = new Map();

export const changePassword = async (req, res) => {
  try {
    const userId = req.user?.id;
    if (!userId) return res.status(401).json({ message: "Unauthorized" });

    const { currentPassword, newPassword } = req.body;

    if (!currentPassword || !newPassword) {
      return res.status(400).json({ message: "Both current and new password are required." });
    }
    if (newPassword.length < 8) {
      return res.status(400).json({ message: "New password must be at least 8 characters." });
    }
    if (currentPassword === newPassword) {
      return res.status(400).json({ message: "New password must be different from your current password." });
    }

    const attempts = failedAttempts.get(userId) || 0;
    if (attempts >= MAX_FAILED_ATTEMPTS) {
      return res.status(423).json({
        code: "ACCOUNT_LOCKED",
        message: "Too many wrong attempts. Please reset your password via email instead.",
      });
    }

    const user = await User.findById(userId).select("password");
    if (!user) return res.status(404).json({ message: "User not found." });

    const matches = await bcrypt.compare(String(currentPassword), user.password);
    if (!matches) {
      const newCount = attempts + 1;
      failedAttempts.set(userId, newCount);
      const remaining = MAX_FAILED_ATTEMPTS - newCount;

      if (remaining <= 0) {
        return res.status(423).json({
          code: "ACCOUNT_LOCKED",
          message: "Too many wrong attempts. Please reset your password via email instead.",
        });
      }

      return res.status(401).json({
        message: `Incorrect current password. ${remaining} attempt${remaining === 1 ? "" : "s"} remaining.`,
        attemptsRemaining: remaining,
      });
    }

    const hashed = await bcrypt.hash(String(newPassword), 10);
    await User.findByIdAndUpdate(userId, { password: hashed });
    failedAttempts.delete(userId);

    notifyPasswordChanged({ userId, ip: req.ip || null }).catch((err) =>
      console.error("[security] notifyPasswordChanged failed:", err.message)
    );

    return res.status(200).json({ message: "Password changed successfully." });
  } catch (err) {
    console.error("[changePassword] error:", err.message);
    return res.status(500).json({ message: "Something went wrong. Please try again." });
  }
};
