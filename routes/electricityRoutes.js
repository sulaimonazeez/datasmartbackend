// routes/electricityRoutes.js
import express from "express";
import { ElectricityPayment } from "../controllers/electricityController.js";
import { VerifyMeterController } from "../controllers/electricityVerifyController.js";
import { verifyToken } from "../middleware/authMiddleware.js";

const router = express.Router();

router.post("/verify", verifyToken, VerifyMeterController);
router.post("/pay", verifyToken, ElectricityPayment);

export default router;