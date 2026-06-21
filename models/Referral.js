import mongoose from "mongoose";
import { registerModel } from "../admin/adminRegistry.js";

const referralSchema = new mongoose.Schema(
  {
    referrer: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true,
    },
    referee: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
      unique: true, // each user can only be referred once
    },
    code: {
      type: String,
      required: true,
    },
    status: {
      type: String,
      enum: ["pending", "active", "rewarded", "rejected"],
      default: "pending",
    },
    signupBonus: {
      type: Number,
      default: 0,
    },
    signupBonusPaid: {
      type: Boolean,
      default: false,
    },
    totalCommissionEarned: {
      type: Number,
      default: 0,
    },

    // ── Fraud review ──────────────────────────────────────────
    // Set by referralService.applyReferralCode() when a signal looks
    // like self-referral-via-burner-account (e.g. same signup IP, or
    // too many referrals from one IP in 24h). Flagged referrals get
    // NO automatic bonus — an admin has to approve them first via
    // POST /admin/referrals/:id/approve.
    signupIp: { type: String, default: null },
    flagged: { type: Boolean, default: false, index: true },
    flagReason: { type: String, default: null },
  },
  { timestamps: true }
);

const Referral = mongoose.model("Referral", referralSchema);
registerModel("Referral", Referral);
export default Referral;
