// Tracks every Payvessel webhook credit to the reseller wallet
// Used for idempotency — prevents double-crediting the same reference
import mongoose from "mongoose";
import { registerModel } from "../admin/adminRegistry.js";

const resellerWalletFundingSchema = new mongoose.Schema({
  reseller:            { type: mongoose.Schema.Types.ObjectId, ref: "ResellerAccount", required: true, index: true },
  transactionReference:{ type: String, required: true, unique: true },
  amountPaid:          { type: Number, required: true },
  amountCredited:      { type: Number, required: true },
  fees:                { type: Number, default: 0 },
  channel:             { type: String, default: "virtual_account" },
  paidAt:              { type: Date,   default: Date.now },
}, { timestamps: true });

resellerWalletFundingSchema.index({ reseller: 1, paidAt: -1 });

const ResellerWalletFunding = mongoose.model("ResellerWalletFunding", resellerWalletFundingSchema);
registerModel("ResellerWalletFunding", ResellerWalletFunding);
export default ResellerWalletFunding;
