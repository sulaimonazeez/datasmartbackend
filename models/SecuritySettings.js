// models/SecuritySettings.js
//
// Singleton config doc (always _id: "global"), same pattern as
// ReferralSettings — admins tune fraud-detection thresholds without a
// redeploy. securityService.getSettings() lazily creates it with these
// defaults.

import mongoose from "mongoose";
import { registerModel } from "../admin/adminRegistry.js";

const securitySettingsSchema = new mongoose.Schema(
  {
    _id: { type: String, default: "global" },

    enabled: { type: Boolean, default: true },

    // New-device login alerts
    newDeviceLoginAlertEnabled: { type: Boolean, default: true },

    // Multiple-failed-logins detection
    failedLoginThreshold: { type: Number, default: 5, min: 1 },
    failedLoginWindowMinutes: { type: Number, default: 15, min: 1 },

    // Unusual transaction pattern detection
    // Any single successful purchase at/above this amount (₦) fires a
    // "large transaction" alert email.
    largeTransactionAmount: { type: Number, default: 50000, min: 0 },
    // N successful purchases within the window below fires a
    // "rapid transactions" alert (rapid-fire spending pattern).
    rapidTransactionCount: { type: Number, default: 5, min: 1 },
    rapidTransactionWindowMinutes: { type: Number, default: 10, min: 1 },
  },
  { timestamps: true, _id: false }
);

const SecuritySettings = mongoose.model("SecuritySettings", securitySettingsSchema);
registerModel("SecuritySettings", SecuritySettings);
export default SecuritySettings;
