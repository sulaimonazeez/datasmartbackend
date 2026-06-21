// routes/autoPurchaseRoutes.js
import express from "express";
import { createAutoPurchase, getAutoPurchaseList,deleteAutoPurchase,  toggleAutoPurchase} from "../controllers/autoPurchaseController.js";
import { verifyToken } from "../middleware/authMiddleware.js";

const router = express.Router();

router.post("/", verifyToken, createAutoPurchase);
router.get("/list", verifyToken, getAutoPurchaseList);
router.patch("/toggle/:id", verifyToken, toggleAutoPurchase);
router.delete("/delete/:id", verifyToken, deleteAutoPurchase);

export default router;