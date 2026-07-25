// admin/promotionsAdminRoutes.js
import express from "express";
import { verifyToken } from "../middleware/authMiddleware.js";
import { isAdmin } from "../middleware/roleMiddleware.js";
import {
  createPromotionWithCoupon,
  listPromotions,
  updatePromotion,
  updateCoupon,
} from "./promotionsAdminController.js";

const router = express.Router();

router.use(verifyToken, isAdmin);

router.get("/", listPromotions);
router.post("/", createPromotionWithCoupon);
router.put("/:id", updatePromotion);
router.put("/coupons/:id", updateCoupon);

export default router;
