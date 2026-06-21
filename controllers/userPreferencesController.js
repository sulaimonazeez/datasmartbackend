// controllers/userPreferencesController.js
//
// Lets a logged-in user manage their own notification preferences, and
// exposes a public (no-auth) one-click unsubscribe link for emails —
// required so unsubscribing works straight from an inbox without
// forcing a login.

import User from "../models/UserDb.js";
import { verifyUnsubscribeToken } from "../utils/unsubscribeToken.js";

const TOGGLEABLE_FIELDS = ["promotions", "announcements", "dailyUpdates", "inApp"];
// securityAlerts / transactional are intentionally excluded — not user-toggleable.

export const getPreferences = async (req, res) => {
  try {
    const user = await User.findById(req.user.id).select("notificationPreferences");
    if (!user) return res.status(404).json({ message: "User not found" });
    res.json({ success: true, preferences: user.notificationPreferences });
  } catch (err) {
    console.error("[GET PREFERENCES]", err.message);
    res.status(500).json({ message: err.message });
  }
};

export const updatePreferences = async (req, res) => {
  try {
    const updates = {};
    for (const key of TOGGLEABLE_FIELDS) {
      if (typeof req.body[key] === "boolean") {
        updates[`notificationPreferences.${key}`] = req.body[key];
      }
    }
    if (Object.keys(updates).length === 0) {
      return res.status(400).json({ message: "No valid preference fields provided." });
    }

    const user = await User.findByIdAndUpdate(req.user.id, { $set: updates }, { new: true }).select(
      "notificationPreferences"
    );
    res.json({ success: true, preferences: user.notificationPreferences });
  } catch (err) {
    console.error("[UPDATE PREFERENCES]", err.message);
    res.status(500).json({ message: err.message });
  }
};

// Public — reached by clicking the unsubscribe link in a marketing email.
// Only ever turns OFF promotions/announcements/dailyUpdates; security and
// transactional emails can never be unsubscribed from this endpoint.
export const unsubscribeViaToken = async (req, res) => {
  try {
    const { token } = req.query;
    if (!token) return res.status(400).send("Missing unsubscribe token.");

    const userId = verifyUnsubscribeToken(token);
    await User.findByIdAndUpdate(userId, {
      $set: {
        "notificationPreferences.promotions": false,
        "notificationPreferences.announcements": false,
        "notificationPreferences.dailyUpdates": false,
      },
    });

    res
      .status(200)
      .type("html")
      .send(
        `<!DOCTYPE html><html><body style="font-family:sans-serif;text-align:center;padding:60px 20px;background:#060810;color:#e2e8f0;">
          <h2>You've been unsubscribed</h2>
          <p>You won't receive promotional or update emails from PayStar anymore.</p>
          <p style="color:#6B7394;font-size:0.85rem;">You'll still receive security alerts and transaction receipts.</p>
        </body></html>`
      );
  } catch (err) {
    res.status(400).send("This unsubscribe link is invalid or has expired.");
  }
};
