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

    // ── Reward type snapshot ─────────────────────────────────────────────────
    // Snapshotted from the campaign at claim time so history reads are accurate
    // even if the campaign is later edited.
    reward_type: {
      type: String,
      enum: ["WALLET_CREDIT", "AIRTIME", "DATA"],
      required: true,
    },

    // ── Fulfillment details ──────────────────────────────────────────────────
    // phone_number: required for AIRTIME and DATA; null for WALLET_CREDIT.
    // For wallet claims the user has no recipient number — the credit goes
    // directly to their account.
    phone_number: {
      type: String,
      default: null,
      trim: true,
    },

    // network: required for AIRTIME and DATA, null otherwise.
    network: {
      type: String,
      default: null,
    },

    // Fingerprint generated client-side (localStorage UUID + user-agent hash).
    // Not unbreakable, but raises the bar significantly against multi-account
    // abuse from the same browser/device.
    device_id: {
      type: String,
      required: true,
    },

    // Stored for audit/fraud analysis — NOT used as a blocking mechanism.
    ip_address: {
      type: String,
      default: null,
    },

    // Amount credited / value of reward delivered (snapshot — reward_amount
    // might change if campaign is edited, so we store what was actually paid).
    amount_credited: {
      type: Number,
      required: true,
    },

    // For AIRTIME / DATA: the PurchaseSchema doc id that was created.
    // Null for WALLET_CREDIT (no purchase record needed).
    purchase_id: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Purchase",
      default: null,
    },

    // Fulfillment status — for VTU rewards the delivery can be pending/failed.
    // Wallet credits are always "delivered" immediately.
    fulfillment_status: {
      type: String,
      enum: ["delivered", "pending", "failed"],
      default: "delivered",
    },
  },
  { timestamps: true }
);

// ── Uniqueness constraints ──────────────────────────────────────────────────
// One claim per user per campaign (always enforced)
giveawayClaimSchema.index({ user: 1, campaign: 1 }, { unique: true });

// One claim per device per campaign
giveawayClaimSchema.index({ device_id: 1, campaign: 1 }, { unique: true });

// One claim per phone number per campaign (for AIRTIME / DATA only).
// We use a sparse index so null phone_numbers do not collide with each other —
// multiple WALLET_CREDIT claims from different users should not be blocked.
giveawayClaimSchema.index(
  { phone_number: 1, campaign: 1 },
  { unique: true, sparse: true, partialFilterExpression: { phone_number: { $type: "string" } } }
);

// Useful for the /history endpoint (user's own claims, newest first)
giveawayClaimSchema.index({ user: 1, createdAt: -1 });

const GiveawayClaim = mongoose.model("GiveawayClaim", giveawayClaimSchema);
registerModel("GiveawayClaim", GiveawayClaim);
export default GiveawayClaim;
