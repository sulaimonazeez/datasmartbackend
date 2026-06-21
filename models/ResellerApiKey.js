// ═══════════════════════════════════════════════════════════
// PayStar — ResellerApiKey Model
// Stores hashed API key + secret per reseller.
// Plain-text key is shown ONCE at generation, never stored.
// ═══════════════════════════════════════════════════════════

import mongoose from "mongoose";
import { registerModel } from "../admin/adminRegistry.js";

const resellerApiKeySchema = new mongoose.Schema(
  {
    reseller: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "ResellerAccount",
      required: true,
      unique: true, // one active key set per reseller
      index: true,
    },

    // SHA-256 hash of the raw API key (format: "psk_<random>")
    // We hash it so even a DB breach doesn't expose keys
    keyHash: {
      type: String,
      required: true,
      unique: true,
      index: true,
    },

    // SHA-256 hash of the secret (used for HMAC signature verification)
    secretHash: {
      type: String,
      required: true,
    },

    // Key prefix shown to reseller so they can identify which key is active
    // e.g. "psk_a1b2c3..." → prefix stored as "psk_a1b2c3"
    keyPrefix: {
      type: String,
      required: true,
    },

    isActive: {
      type: Boolean,
      default: true,
    },

    // Track when key was last used (update on each successful auth)
    lastUsedAt: {
      type: Date,
    },

    // Previous key hash kept briefly during rotation grace period
    previousKeyHash: {
      type: String,
      default: null,
    },
    previousKeyExpiresAt: {
      type: Date,
      default: null,
    },
  },
  { timestamps: true }
);

const ResellerApiKey = mongoose.model("ResellerApiKey", resellerApiKeySchema);
registerModel("ResellerApiKey", ResellerApiKey);

export default ResellerApiKey;
