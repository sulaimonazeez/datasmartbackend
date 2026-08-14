// admin/purchasesAdminRoutes.js
import express from "express";
import { verifyToken } from "../middleware/authMiddleware.js";
import { isAdmin } from "../middleware/roleMiddleware.js";
import {
  getPurchasesDashboard,
  updatePurchaseRecord,
} from "../controllers/adminPurchasesController.js";

const router = express.Router();

router.use(verifyToken, isAdmin);

router.get("/dashboard", getPurchasesDashboard);
router.put("/:id", updatePurchaseRecord);

export default router;
