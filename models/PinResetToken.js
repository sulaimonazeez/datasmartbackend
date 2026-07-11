// models/PinResetToken.js
//
// Mirrors OtpToken.js (used for password reset) exactly, so PIN reset
// gets the same proven security properties: hashed OTP at rest, short
// TTL, single-use via `used` flag, auto-deleted by Mongo on expiry.

import mongoose from "mongoose";

const pinResetTokenSchema = new mongoose.Schema(
  {
    user: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    otp: {
      type: String,
      required: true,
    },
    expiresAt: {
      type: Date,
      required: true,
    },
    used: {
      type: Boolean,
      default: false,
    },
  },
  { timestamps: true }
);

// Auto-delete expired tokens
pinResetTokenSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export default mongoose.model("PinResetToken", pinResetTokenSchema);