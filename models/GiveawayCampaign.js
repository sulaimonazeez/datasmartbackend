import mongoose from "mongoose";
import { registerModel } from "../admin/adminRegistry.js";

const giveawayCampaignSchema = new mongoose.Schema(
  {
    title: {
      type: String,
      required: true,
      trim: true,
    },
    description: {
      type: String,
      required: true,
      trim: true,
    },
    reward_amount: {
      type: Number,
      required: true,
      min: 1,
    },
    total_winners: {
      type: Number,
      required: true,
      min: 1,
    },
    claimed_count: {
      type: Number,
      default: 0,
      min: 0,
    },
    start_time: {
      type: Date,
      required: true,
    },
    end_time: {
      type: Date,
      required: true,
    },
    // "active" — open for claims; "inactive" — closed (manually or auto)
    status: {
      type: String,
      enum: ["active", "inactive"],
      default: "inactive",
    },
    created_by: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
  },
  { timestamps: true }
);

// Compound index: fast lookup of active campaigns within time window
giveawayCampaignSchema.index({ status: 1, start_time: 1, end_time: 1 });

const GiveawayCampaign = mongoose.model("GiveawayCampaign", giveawayCampaignSchema);
registerModel("GiveawayCampaign", GiveawayCampaign);
export default GiveawayCampaign;
