// routes/securityRoutes.js
//
// User-facing counterpart to admin/securityAdminRoutes.js — lets a
// logged-in user see their OWN recent login activity and known
// devices, scoped to req.user.id only (never another user's data).

import express from "express";
import { verifyToken } from "../middleware/authMiddleware.js";
import LoginActivity from "../models/LoginActivity.js";
import UserDevice from "../models/UserDevice.js";

const router = express.Router();
router.use(verifyToken);

// GET /api/security/activity — last 20 login attempts for this account
router.get("/activity", async (req, res) => {
  try {
    const activity = await LoginActivity.find({ user: req.user.id })
      .sort({ createdAt: -1 })
      .limit(20)
      .select("status ip userAgent isNewDevice createdAt");
    res.status(200).json({ activity });
  } catch (err) {
    res.status(500).json({ message: "Failed to load login activity" });
  }
});

// GET /api/security/devices — devices recognized for this account
router.get("/devices", async (req, res) => {
  try {
    const devices = await UserDevice.find({ user: req.user.id })
      .sort({ lastSeenAt: -1 })
      .select("userAgent firstSeenIp lastSeenIp firstSeenAt lastSeenAt");
    res.status(200).json({ devices });
  } catch (err) {
    res.status(500).json({ message: "Failed to load devices" });
  }
});

export default router;
