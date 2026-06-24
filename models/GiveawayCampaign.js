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

    // ── Reward type ──────────────────────────────────────────────────────────
    // WALLET_CREDIT: credit the user's wallet directly.
    // AIRTIME:       deliver airtime to a phone number the user enters at claim.
    // DATA:          deliver a data bundle the user selects at claim.
    reward_type: {
      type: String,
      enum: ["WALLET_CREDIT", "AIRTIME", "DATA"],
      required: true,
      default: "WALLET_CREDIT",
    },

    // ── Reward value ─────────────────────────────────────────────────────────
    // For WALLET_CREDIT / AIRTIME: the naira amount.
    // For DATA: the serviceId of the data plan (resolved to amount server-side).
    reward_amount: {
      type: Number,
      required: true,
      min: 1,
    },

    // For DATA reward type only. Stores the Inlomax serviceID, dataPlan label,
    // and network so the admin can describe what bundle is being given and the
    // backend can call the provider without trusting client input.
    data_plan: {
      service_id: { type: String },  // e.g. "1234" from DataPlan.serviceID
      network:    { type: String },  // "MTN" / "Airtel" / "Glo" / "9mobile"
      label:      { type: String },  // human-readable, e.g. "1GB MTN Gifting"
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
