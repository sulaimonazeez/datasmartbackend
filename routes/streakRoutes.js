import express from "express";
import { verifyToken } from "../middleware/authMiddleware.js";
import { getStreak, claimStreakReward } from "../controllers/streakController.js";

const streakRouter = express.Router();

streakRouter.get("/",       verifyToken, getStreak);
streakRouter.post("/claim", verifyToken, claimStreakReward);

export default streakRouter;
