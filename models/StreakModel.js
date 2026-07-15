import mongoose from "mongoose";
import { registerModel } from "../admin/adminRegistry.js";

const streakSchema = new mongoose.Schema(
  {
    user: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
      unique: true,
    },
    current_streak: {
      type: Number,
      default: 0,
    },
    longest_streak: {
      type: Number,
      default: 0,
    },
    last_purchase_date: {
      type: String, // "YYYY-MM-DD" in WAT timezone
      default: null,
    },
    streak_completed_count: {
      type: Number,
      default: 0,
    },
    // Unclaimed rewards waiting to be claimed
    pending_rewards: {
      type: Number,
      default: 0,
    },
  },
  { timestamps: true }
);

const Streak = mongoose.model("Streak", streakSchema);
registerModel("Streak", Streak);
export default Streak;
