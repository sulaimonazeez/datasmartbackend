// routes/examRoutes.js
import express from "express";
import { ExamPinPurchase } from "../controllers/examController.js";
import { verifyToken } from "../middleware/authMiddleware.js";

const router = express.Router();

router.post("/pay", verifyToken, ExamPinPurchase);

export default router;