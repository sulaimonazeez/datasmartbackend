import express from "express";
import { verifyToken } from "../middleware/authMiddleware.js";
import { isAdmin } from "../middleware/roleMiddleware.js";
import { getAllUsers, getUserById, adjustBalance, banUser, unbanUser } from "./usersAdminController.js";

const router = express.Router();

router.use(verifyToken, isAdmin);

router.get("/", getAllUsers);
router.get("/:id", getUserById);
router.post("/:id/balance-adjustment", adjustBalance);
router.post("/:id/ban", banUser);
router.post("/:id/unban", unbanUser);

export default router;