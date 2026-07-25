import express from "express";
import { sendSupportMessage } from "../controllers/supportController.js";
import { verifyToken } from "../middleware/authMiddleware.js";

const router = express.Router();

// POST /api/support/message
router.post("/message", verifyToken, sendSupportMessage);

export default router;
