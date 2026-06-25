// routes/pushRoutes.js

import express from "express";
import { verifyToken } from "../middleware/authMiddleware.js";
import {
  registerSubscription,
  removeSubscription,
} from "../controllers/pushSubscriptionController.js";

const pushRouter = express.Router();

// POST /api/push/subscribe   — save browser push subscription
pushRouter.post("/subscribe",   verifyToken, registerSubscription);

// POST /api/push/unsubscribe — deactivate subscription
pushRouter.post("/unsubscribe", verifyToken, removeSubscription);

export default pushRouter;
