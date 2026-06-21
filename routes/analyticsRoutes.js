// routes/analyticsRoutes.js
import express from "express";
import { verifyToken } from "../middleware/authMiddleware.js";
import { getMySummary, getMyMonthlySpending } from "../controllers/analyticsController.js";

const router = express.Router();
router.use(verifyToken);

router.get("/summary", getMySummary);
router.get("/monthly", getMyMonthlySpending);

export default router;
