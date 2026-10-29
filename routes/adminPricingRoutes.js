import express from "express";
import { verifyToken } from "../middleware/authMiddleware.js";
import { isAdmin } from "../middleware/roleMiddleware.js";
import { listRules, saveRule, deleteRule, listPlans, profitReport } from "../controllers/adminPricingController.js";

const router = express.Router();
router.use(verifyToken, isAdmin); // every pricing route is admin only

router.get("/rules", listRules);
router.put("/rules", saveRule);
router.delete("/rules/:id", deleteRule);
router.get("/plans", listPlans);
router.get("/profit", profitReport);

export default router;
