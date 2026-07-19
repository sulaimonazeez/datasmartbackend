// admin/transactionsAdminRoutes.js
import express from "express";
import { verifyToken } from "../middleware/authMiddleware.js";
import { isAdmin } from "../middleware/roleMiddleware.js";
import {
  getAllTransactions,
  getTransactionById,
  updateTransaction,
} from "./transactionsAdminController.js";

const router = express.Router();

router.use(verifyToken, isAdmin);

router.get("/", getAllTransactions);
router.get("/:id", getTransactionById);
router.put("/:id", updateTransaction);

export default router;
