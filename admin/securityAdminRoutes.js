// admin/securityAdminRoutes.js
import express from "express";
import {
  getSettings,
  updateSettings,
  getAlerts,
  reviewAlert,
  getLoginActivity,
} from "./securityAdminController.js";
import { verifyToken } from "../middleware/authMiddleware.js";
import { isAdmin } from "../middleware/roleMiddleware.js";

const router = express.Router();

router.use(verifyToken, isAdmin);

router.get("/settings", getSettings);
router.put("/settings", updateSettings);

router.get("/alerts", getAlerts);
router.post("/alerts/:id/review", reviewAlert);

router.get("/login-activity", getLoginActivity);

export default router;
