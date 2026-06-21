// routes/cronNotificationRoutes.js
import express from "express";
import { runNotificationCron } from "../controllers/cron/notificationCronController.js";
import { verifyCronSecret } from "../middleware/cronSecretMiddleware.js";

const router = express.Router();

router.get("/run", verifyCronSecret, runNotificationCron);

export default router;
