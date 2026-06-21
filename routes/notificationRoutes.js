import express from "express";
import {
  getNotifications,
  markAsRead,
  markAllAsRead,
  deleteNotification,
  clearAllNotifications,
} from "../controllers/notificationController.js";

import { verifyToken } from "../middleware/authMiddleware.js";

const router = express.Router();

router.get("/", verifyToken, getNotifications);

router.patch("/read/:id", verifyToken, markAsRead);
router.patch("/read-all", verifyToken, markAllAsRead);

router.delete("/delete/:id", verifyToken, deleteNotification);
router.delete("/clear-all", verifyToken, clearAllNotifications);

export default router;