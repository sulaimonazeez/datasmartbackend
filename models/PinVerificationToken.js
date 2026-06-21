// models/PinVerificationToken.js
//
// Issued by verifyController after a correct PIN is entered. The purchase
// routes (airtime/data/cable) require one of these via requirePinToken
// middleware — closing the gap where a valid JWT alone was enough to hit
// a purchase endpoint with no PIN check at all.
//
// Single-use: requirePinToken consumes it with findOneAndDelete, so it
// can't be replayed. Short TTL: auto-deleted by Mongo shortly after
// issuance even if never used, same pattern as the existing OTP model.

import mongoose from "mongoose";

const pinVerificationTokenSchema = new mongoose.Schema(
  {
    user: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true,
    },
    token: {
      type: String,
      required: true,
      unique: true,
    },
    expiresAt: {
      type: Date,
      required: true,
    },
  },
  { timestamps: true }
);

// Auto-delete expired tokens
pinVerificationTokenSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

const PinVerificationToken = mongoose.model("PinVerificationToken", pinVerificationTokenSchema);
export default PinVerificationToken;
