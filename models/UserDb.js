import mongoose from "mongoose";
import crypto from "crypto";
import { registerModel } from "../admin/adminRegistry.js";
const userSchema = new mongoose.Schema(
  {
    firstName: { type: String, required: true, trim: true },
    lastName: { type: String, required: true, trim: true },
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    phoneNumber: { type: String, required: true, unique: true, trim: true },
    password: { type: String, required: true },
    role: { type: String, enum: ["user", "admin", "staff"], default: "user" },

    // ── Referral system ──────────────────────────────────────────
    // Persisted, indexed referral code. Generated with the SAME
    // deterministic sha256(userId) algorithm the old code computed
    // on-the-fly (so codes already shared by existing users keep
    // working), but now stored + indexed so lookups are O(log n)
    // instead of scanning every user in the DB. See scripts/backfillReferralCodes.js
    // for backfilling existing accounts that predate this field.
    referralCode: { type: String, unique: true, sparse: true, index: true },
    // IP captured at signup — used only as a referral fraud signal
    // (e.g. referrer + referee sharing the same signup IP). Not used
    // for anything else yet; the security/trust phase will build on it.
    signupIp: { type: String, default: null },

    // ── Notification Center: audience segmentation ──────────────
    // NOTE: This codebase has no email/account verification flow today,
    // so `isVerified` defaults to true (treats existing + new signups as
    // "verified") purely so the "Verified users" audience segment isn't
    // permanently empty. Wire this to a real verification flow later if
    // one gets built, and flip the default as needed.
    isVerified: { type: Boolean, default: true },
    // No suspend/ban system exists yet either — this is a forward-looking
    // flag an admin can flip off to exclude a user from "Active users"
    // sends (and, later, from logging in) without deleting the account.
    isActive: { type: Boolean, default: true },

    // ── Notification Center: per-user channel/category preferences ──
    notificationPreferences: {
      promotions:      { type: Boolean, default: true },
      announcements:   { type: Boolean, default: true },
      dailyUpdates:    { type: Boolean, default: true },
      // Security alerts & transaction emails are not user-toggleable —
      // these fields exist so admin tooling can display the setting,
      // but sending logic always treats them as true (see EmailProvider).
      securityAlerts:  { type: Boolean, default: true },
      transactional:   { type: Boolean, default: true },
      inApp:           { type: Boolean, default: true },
    },
  },
  {
    timestamps: true,
  }
);


// Auto-populate referralCode for new users so every signup path
// (and future ones) gets one for free — no controller needs to
// remember to set it. Uses the same algorithm the rest of the
// referral system expects so codes are always derivable/verifiable.
userSchema.pre("save", function (next) {
  if (this.isNew && !this.referralCode) {
    this.referralCode = crypto
      .createHash("sha256")
      .update(this._id.toString())
      .digest("hex")
      .slice(0, 8)
      .toUpperCase();
  }
  next();
});

const User = mongoose.model("User", userSchema);
registerModel("User", User);
export default User;