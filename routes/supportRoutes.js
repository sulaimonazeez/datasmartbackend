import express from "express";
import { sendSupportMessage } from "../controllers/supportController.js";

const router = express.Router();

// POST /api/support/message
router.post("/message", sendSupportMessage);

export default router;
