// controllers/pushSubscriptionController.js
//
// Handles browser push subscription registration and removal.
// Called by the frontend's NotificationPrompt after the browser
// returns a PushSubscription object from pushManager.subscribe().

import PushSubscription from "../models/PushSubscription.js";

/**
 * POST /api/push/subscribe
 * Body: { endpoint, keys: { p256dh, auth }, expirationTime? }
 *
 * Upserts the subscription so re-registering (e.g. after a SW update)
 * is always safe — never creates duplicates.
 */
export const registerSubscription = async (req, res) => {
  try {
    const { endpoint, keys, expirationTime } = req.body;

    if (!endpoint || !keys?.p256dh || !keys?.auth) {
      return res.status(400).json({
        message: "Invalid push subscription — endpoint and keys are required.",
      });
    }

    const userAgent = req.headers["user-agent"]?.slice(0, 256) || null;

    await PushSubscription.findOneAndUpdate(
      { endpoint },
      {
        $set: {
          user:        req.user.id,
          endpoint,
          keys:        { p256dh: keys.p256dh, auth: keys.auth },
          userAgent,
          isActive:    true,
          lastUsedAt:  new Date(),
        },
      },
      { upsert: true, new: true }
    );

    console.log(`[PUSH] Subscription registered: user=${req.user.id}`);
    return res.status(200).json({ message: "Push subscription registered." });
  } catch (err) {
    console.error("[PUSH] registerSubscription error:", err.message);
    return res.status(500).json({ message: "Server error." });
  }
};

/**
 * POST /api/push/unsubscribe
 * Body: { endpoint }
 *
 * Marks the subscription inactive. Called when the user explicitly
 * turns off notifications in Settings.
 */
export const removeSubscription = async (req, res) => {
  try {
    const { endpoint } = req.body;
    if (!endpoint) {
      return res.status(400).json({ message: "endpoint is required." });
    }

    await PushSubscription.findOneAndUpdate(
      { endpoint, user: req.user.id },
      { $set: { isActive: false } }
    );

    console.log(`[PUSH] Subscription removed: user=${req.user.id}`);
    return res.status(200).json({ message: "Push subscription removed." });
  } catch (err) {
    console.error("[PUSH] removeSubscription error:", err.message);
    return res.status(500).json({ message: "Server error." });
  }
};
