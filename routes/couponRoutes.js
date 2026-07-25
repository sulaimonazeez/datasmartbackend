import express from "express";
import { verifyToken } from "../middleware/authMiddleware.js";
import { previewCoupon } from "../controllers/couponPreviewController.js";

const router = express.Router();
router.post("/preview", verifyToken, previewCoupon);
export default router;