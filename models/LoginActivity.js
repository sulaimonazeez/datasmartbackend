// models/LoginActivity.js
//
// Append-only audit log: ONE row per login attempt, success or failure.
// This is what satisfies "IP tracking per login" + "device/session
// tracking" from the spec, and is the data multiple-failed-login
// detection is computed from (see services/securityService.js).
//
// Deliberately NOT tied to req.user existing — failed attempts against
// an email that doesn't match any account are still logged (by email
// string only) so brute-force/enumeration attempts are visible to
// admins even though there's no account to notify.

import mongoose from "mongoose";
import { registerModel } from "../admin/adminRegistry.js";

const loginActivitySchema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null, index: true },
    emailAttempted: { type: String, required: true, lowercase: true, trim: true, index: true },

    status: {
      type: String,
      enum: ["success", "failed_password", "failed_not_found"],
      required: true,
    },

    ip: { type: String, default: null },
    userAgent: { type: String, default: null },
    // sha256(userAgent) — see securityService.hashDevice(). Coarse but
    // dependency-free "device" fingerprint; good enough to tell
    // "same browser/OS as before" from "something new".
    deviceHash: { type: String, default: null, index: true },
    isNewDevice: { type: Boolean, default: false },
  },
  { timestamps: true }
);

loginActivitySchema.index({ emailAttempted: 1, status: 1, createdAt: -1 });
loginActivitySchema.index({ user: 1, createdAt: -1 });

const LoginActivity = mongoose.model("LoginActivity", loginActivitySchema);
registerModel("LoginActivity", LoginActivity);
export default LoginActivity;
