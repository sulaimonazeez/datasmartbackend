import mongoose from "mongoose";
import { registerModel } from "../admin/adminRegistry.js";

// One row per attempted outbound transfer from your Payvessel wallet to
// your Inlomax funding account, triggered by a user's deposit webhook.
//
// `source_reference` is the *inbound* WalletFunding.transaction_reference
// (the user's deposit) — unique, so the same deposit can never trigger a
// second outbound transfer even if the webhook fires more than once.
//
// `transfer_reference` is the *outbound* reference sent to Payvessel's
// transfer endpoint (must be globally unique per Payvessel's docs).
const inlomaxTopupSchema = new mongoose.Schema(
  {
    source_reference: {
      type: String,
      unique: true,
      required: true,
    },
    transfer_reference: {
      type: String,
      unique: true,
      required: true,
    },
    user: {
      type: String, // email, matches WalletFunding's convention
      required: true,
    },
    amount: {
      type: Number,
      required: true,
    },
    status: {
      type: String,
      enum: ["pending", "success", "failed"],
      default: "pending",
    },
    payvesselSessionId: {
      type: String,
    },
    failureReason: {
      type: String,
    },
    rawResponse: {
      type: mongoose.Schema.Types.Mixed,
    },
  },
  { timestamps: true }
);

const InlomaxTopup = mongoose.model("InlomaxTopup", inlomaxTopupSchema);
registerModel("InlomaxTopup", InlomaxTopup);
export default InlomaxTopup;
