import mongoose from "mongoose";
import { registerModel } from "../admin/adminRegistry.js";

const giveawayClaimSchema = new mongoose.Schema(
  {
    user: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    campaign: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "GiveawayCampaign",
      required: true,
    },
    phone_number: {
      type: String,
      required: true,
      trim: true,
    },
    // Fingerprint generated client-side (localStorage UUID + user-agent hash).
    // Not unbreakable, but raises the bar significantly against multi-account
    // abuse from the same browser/device. Stored as plain text — not a secret.
    device_id: {
      type: String,
      required: true,
    },
    // Stored for audit/fraud analysis — NOT used as a blocking mechanism.
    // See controller comments for the IP policy rationale.
    ip_address: {
      type: String,
      default: null,
    },
    // Amount credited to wallet at claim time (snapshot — reward_amount
    // might change if campaign is edited, so we store what was actually paid)
    amount_credited: {
      type: Number,
      required: true,
    },
  },
  { timestamps: true }
);

// ── Uniqueness constraints ──────────────────────────────────────────────────
// These compound unique indexes are the last line of defence against
// duplicate claims even if the application layer fails (e.g. race condition
// or a bug in the controller). MongoDB will reject the insert at the
// storage layer, so no double-credit is possible.

// One claim per user per campaign
giveawayClaimSchema.index({ user: 1, campaign: 1 }, { unique: true });

// One claim per phone number per campaign
giveawayClaimSchema.index({ phone_number: 1, campaign: 1 }, { unique: true });

// One claim per device per campaign
giveawayClaimSchema.index({ device_id: 1, campaign: 1 }, { unique: true });

// Useful for the /history endpoint (user's own claims, newest first)
giveawayClaimSchema.index({ user: 1, createdAt: -1 });

const GiveawayClaim = mongoose.model("GiveawayClaim", giveawayClaimSchema);
registerModel("GiveawayClaim", GiveawayClaim);
export default GiveawayClaim;
