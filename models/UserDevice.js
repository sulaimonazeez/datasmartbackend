// models/UserDevice.js
//
// One row per (user, deviceHash) the user has ever successfully logged
// in from. A login from a deviceHash NOT in this collection for that
// user is what triggers the "new device" login alert — the row is
// created the moment that alert fires, so the SAME device never
// re-triggers an alert again.

import mongoose from "mongoose";
import { registerModel } from "../admin/adminRegistry.js";

const userDeviceSchema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true },
    deviceHash: { type: String, required: true },
    userAgent: { type: String, default: null },
    firstSeenIp: { type: String, default: null },
    lastSeenIp: { type: String, default: null },
    firstSeenAt: { type: Date, default: Date.now },
    lastSeenAt: { type: Date, default: Date.now },
  },
  { timestamps: true }
);

userDeviceSchema.index({ user: 1, deviceHash: 1 }, { unique: true });

const UserDevice = mongoose.model("UserDevice", userDeviceSchema);
registerModel("UserDevice", UserDevice);
export default UserDevice;
