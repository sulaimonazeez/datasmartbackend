// routes/userPreferencesRoutes.js
import express from "express";
import {
  getPreferences,
  updatePreferences,
  unsubscribeViaToken,
} from "../controllers/userPreferencesController.js";
import { verifyToken } from "../middleware/authMiddleware.js";

const router = express.Router();

// Public — no auth, reached directly from an email link.
router.get("/unsubscribe", unsubscribeViaToken);

// Authenticated — manage preferences from inside the app.
router.get("/", verifyToken, getPreferences);
router.patch("/", verifyToken, updatePreferences);

export default router;
