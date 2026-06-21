// models/ReferralSettings.js
//
// Singleton config document (always _id: "global") so admins can tune
// referral economics without a redeploy. referralService.getSettings()
// lazily creates it with these defaults — which match the constants the
// old hardcoded referralController used, so behavior is unchanged until
// an admin actually edits something via /admin/referrals/settings.

import mongoose from "mongoose";
import { registerModel } from "../admin/adminRegistry.js";

const referralSettingsSchema = new mongoose.Schema(
  {
    _id: { type: String, default: "global" },

    enabled: { type: Boolean, default: true },

    // Paid to the new user immediately at signup, if their referral
    // code is valid and not flagged for fraud review.
    refereeWelcomeBonus: { type: Number, default: 100, min: 0 },

    // Paid to the referrer once the referee completes their FIRST
    // successful transaction (not at signup — ties the reward to real
    // economic activity instead of free-to-create accounts).
    referrerFirstTransactionBonus: { type: Number, default: 200, min: 0 },

    // Ongoing commission paid to the referrer on every successful
    // transaction the referee makes (including the first one, on top
    // of the first-transaction bonus above).
    commissionRate: { type: Number, default: 0.02, min: 0, max: 1 },
    commissionEnabled: { type: Boolean, default: true },

    // Anti-abuse: max referral signups allowed from a single signup IP
    // within a rolling 24h window before new ones from that IP get
    // auto-flagged for admin review instead of auto-rewarded. 0 = off.
    maxReferralsPerIpPerDay: { type: Number, default: 5, min: 0 },
  },
  { timestamps: true, _id: false }
);

const ReferralSettings = mongoose.model("ReferralSettings", referralSettingsSchema);
registerModel("ReferralSettings", ReferralSettings);
export default ReferralSettings;
