import mongoose from "mongoose";
import { registerModel } from "../admin/adminRegistry.js";

const notificationSchema = new mongoose.Schema(
  {
    user: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    title: {
      type: String,
      required: true,
    },
    body: {
      type: String,
      required: true,
    },
    type: {
      type: String,
      enum: [
        "data",
        "airtime",
        "cable",
        "electricity",
        "wallet",
        "security",
        "promo",
        "alert",
        "system",
        "auto_buy",
      ],
      default: "system",
    },
    read: {
      type: Boolean,
      default: false,
    },
  },
  { timestamps: true }
);

// ✅ CREATE MODEL FIRST
const Notification = mongoose.model("Notification", notificationSchema);

// ✅ REGISTER MODEL (NOT SCHEMA)
registerModel("Notification", Notification);

export default Notification;