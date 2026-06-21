// routes/admin/notificationCampaignRoutes.js
import express from "express";
import {
  createCampaign,
  listCampaigns,
  getCampaign,
  updateCampaign,
  deleteCampaign,
  duplicateCampaign,
  previewCampaign,
  sendCampaignNow,
  scheduleCampaign,
  cancelCampaign,
  toggleRecurrence,
} from "../../controllers/admin/notificationCampaignController.js";
import { verifyToken } from "../../middleware/authMiddleware.js";
import { isAdmin } from "../../middleware/roleMiddleware.js";
import { notificationSendRateLimiter } from "../../middleware/notificationRateLimiter.js";

const router = express.Router();

router.use(verifyToken, isAdmin);

router.post("/", createCampaign);
router.get("/", listCampaigns);
router.post("/preview", previewCampaign); // preview unsaved draft (body = campaign fields)
router.get("/:id", getCampaign);
router.put("/:id", updateCampaign);
router.delete("/:id", deleteCampaign);
router.post("/:id/duplicate", duplicateCampaign);
router.get("/:id/preview", previewCampaign); // preview a saved campaign
router.post("/:id/send", notificationSendRateLimiter, sendCampaignNow);
router.post("/:id/schedule", notificationSendRateLimiter, scheduleCampaign);
router.post("/:id/cancel", cancelCampaign);
router.patch("/:id/recurrence", toggleRecurrence);

export default router;
