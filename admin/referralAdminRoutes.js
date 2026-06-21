// routes/admin/referralAdminRoutes.js
import express from "express";
import {
  getSettings,
  updateSettings,
  getFlaggedReferrals,
  approveReferral,
  rejectReferral,
  getAllReferralTransactions,
} from "./referralAdminController.js";
import { verifyToken } from "../middleware/authMiddleware.js";
import { isAdmin } from "../middleware/roleMiddleware.js";

const router = express.Router();

router.use(verifyToken, isAdmin);

router.get("/settings", getSettings);
router.put("/settings", updateSettings);

router.get("/flagged", getFlaggedReferrals);
router.post("/:id/approve", approveReferral);
router.post("/:id/reject", rejectReferral);

router.get("/transactions", getAllReferralTransactions);

export default router;
