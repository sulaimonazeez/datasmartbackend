// models/PushSubscription.js
//
// Stores one Web Push subscription object per user per browser/device.
// A user can have multiple active subscriptions (phone browser, laptop
// Chrome, laptop Firefox etc.). The engine fans out to all of them.
//
// The subscription object saved here is exactly what the browser's
// pushManager.subscribe() returns, serialised via .toJSON():
//   { endpoint, keys: { p256dh, auth } }
//
// We key uniqueness on `endpoint` alone — the endpoint URL is the
// browser's stable identifier for a push subscription and is already
// globally unique across browsers and users.

import mongoose from "mongoose";
import { registerModel } from "../admin/adminRegistry.js";

const pushSubscriptionSchema = new mongoose.Schema(
  {
    user: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true,
    },

    // Full W3C PushSubscription JSON — sent by the browser as-is.
    endpoint: {
      type: String,
      required: true,
      unique: true,   // one doc per browser subscription
    },

    // VAPID encryption keys from the browser
    keys: {
      p256dh: { type: String, required: true },
      auth:   { type: String, required: true },
    },

    // User-agent snapshot for display in admin (optional, informational)
    userAgent: {
      type: String,
      default: null,
    },

    // Track last successful delivery so we can expire dead subscriptions
    lastUsedAt: {
      type: Date,
      default: Date.now,
    },

    // Mark stale subscriptions that returned HTTP 410 Gone from the
    // push service (browser unsubscribed / cleared data). We mark
    // instead of delete so we have an audit trail.
    isActive: {
      type: Boolean,
      default: true,
      index: true,
    },
  },
  { timestamps: true }
);

// Fast lookup: all active subscriptions for a user
pushSubscriptionSchema.index({ user: 1, isActive: 1 });

const PushSubscription = mongoose.model("PushSubscription", pushSubscriptionSchema);
registerModel("PushSubscription", PushSubscription);
export default PushSubscription;
