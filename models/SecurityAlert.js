// models/SecurityAlert.js
//
// One row per security event the system has actually acted on (sent an
// email / flagged for review about) — the admin-facing "Security"
// dashboard feed. Kept separate from the raw LoginActivity log: that's
// every attempt, this is only the events that crossed a threshold and
// produced a notification.

import mongoose from "mongoose";
import { registerModel } from "../admin/adminRegistry.js";

const securityAlertSchema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true },
    type: {
      type: String,
      enum: [
        "new_device_login",
        "multiple_failed_logins",
        "password_changed",
        "large_transaction",
        "rapid_transactions",
      ],
      required: true,
      index: true,
    },
    message: { type: String, required: true },
    metadata: { type: mongoose.Schema.Types.Mixed, default: {} },
    // Admin can mark an alert reviewed so the dashboard feed isn't
    // permanently cluttered with old, already-handled events.
    reviewed: { type: Boolean, default: false },
  },
  { timestamps: true }
);

securityAlertSchema.index({ type: 1, createdAt: -1 });

const SecurityAlert = mongoose.model("SecurityAlert", securityAlertSchema);
registerModel("SecurityAlert", SecurityAlert);
export default SecurityAlert;
