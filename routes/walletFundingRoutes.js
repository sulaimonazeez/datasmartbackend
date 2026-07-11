// routes/walletFundingRoutes.js
import express from "express";
import { getFundingHistory } from "../controllers/walletFundingController.js";
import { verifyToken } from "../middleware/authMiddleware.js";

const router = express.Router();

router.get("/history", verifyToken, getFundingHistory);

export default router;