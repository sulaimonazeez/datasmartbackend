import express from "express";
import { verifyToken } from "../middleware/authMiddleware.js";
import { isAdmin } from "../middleware/roleMiddleware.js";
import { getAllUsers, getUserById, adjustBalance } from "./usersAdminController.js";

const router = express.Router();

router.use(verifyToken, isAdmin);

router.get("/", getAllUsers);
router.get("/:id", getUserById);
router.post("/:id/balance-adjustment", adjustBalance);

export default router;