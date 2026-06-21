import mongoose from "mongoose";
import { registerModel } from "../admin/adminRegistry.js";

const referralTransactionSchema = new mongoose.Schema(
  {
    referrer: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    referee: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    type: {
      type: String,
      enum: ["signup_bonus", "commission"],
      required: true,
    },
    amount: {
      type: Number,
      required: true,
    },
    description: {
      type: String,
    },
    sourceTransactionId: {
      type: mongoose.Schema.Types.ObjectId,
      default: null,
    },
  },
  { timestamps: true }
);

// Idempotency guard: a given source transaction can only ever produce
// ONE referral transaction of a given type (e.g. one "commission" row
// per Purchase). This is what referralService relies on to safely
// no-op if processSuccessfulPurchase() is ever called twice for the
// same purchase (retry, duplicate webhook, etc.) — the duplicate
// insert throws E11000 and the service catches it as "already paid".
// sparse: rows with sourceTransactionId === null (legacy/manual rows)
// aren't subject to this constraint.
referralTransactionSchema.index(
  { sourceTransactionId: 1, type: 1 },
  { unique: true, sparse: true }
);

const ReferralTransaction = mongoose.model("ReferralTransaction", referralTransactionSchema);
registerModel("ReferralTransaction", ReferralTransaction);
export default ReferralTransaction;
