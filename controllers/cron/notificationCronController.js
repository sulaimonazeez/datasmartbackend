// controllers/cron/notificationCronController.js
//
// Single HTTP endpoint, hit on a timer, that does the work BullMQ's
// worker process would normally do — but as a stateless request/
// response cycle, which is what Vercel serverless requires.
//
// Each invocation:
//   1. Dispatches any due scheduled/recurring campaigns (moves them
//      from "scheduled" -> "sending" and materializes their recipient
//      queue).
//   2. Processes one batch of pending recipients for every campaign
//      currently "sending".
//
// Wire this to run frequently (see vercel.json "crons" + the README
// note about Hobby vs Pro cadence limits, or an external scheduler).

import {
  dispatchDueCampaigns,
  processBatch,
  getActiveCampaignIds,
} from "../../services/notification/NotificationEngine.js";

export const runNotificationCron = async (req, res) => {
  try {
    const dispatch = await dispatchDueCampaigns();

    const activeCampaignIds = await getActiveCampaignIds();
    const results = [];
    for (const campaignId of activeCampaignIds) {
      const result = await processBatch(campaignId);
      results.push({ campaignId, ...result });
    }

    res.json({
      success: true,
      dispatchedCampaigns: dispatch.queuedCampaignIds,
      processed: results,
    });
  } catch (err) {
    console.error("[NOTIFICATION CRON ERROR]", err.message);
    res.status(500).json({ success: false, message: err.message });
  }
};
