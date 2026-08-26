// routes/realtimeRoute.js
import express from "express";
import { getRealtimeToken, getResellerRealtimeToken } from "../controllers/realtimeController.js";
import { verifyToken } from "../middleware/authMiddleware.js";
import { resellerJwtMiddleware } from "../middleware/resellerJwtMiddleware.js";

const router = express.Router();

router.get("/token", verifyToken, getRealtimeToken);
router.get("/reseller-token", resellerJwtMiddleware, getResellerRealtimeToken);

export default router;
