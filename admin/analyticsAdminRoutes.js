// admin/analyticsAdminRoutes.js
import express from "express";
import { verifyToken } from "../middleware/authMiddleware.js";
import { isAdmin } from "../middleware/roleMiddleware.js";
import {
  getRevenueOverview,
  getDailyVolume,
  getActiveUsers,
  getTopSpenders,
} from "./analyticsAdminController.js";

const router = express.Router();
router.use(verifyToken, isAdmin);

router.get("/revenue", getRevenueOverview);
router.get("/daily-volume", getDailyVolume);
router.get("/active-users", getActiveUsers);
router.get("/top-spenders", getTopSpenders);

export default router;
