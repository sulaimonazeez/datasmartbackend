import mongoose from "mongoose";
import { registerModel } from "../admin/adminRegistry.js";

const virtualCardSchema = new mongoose.Schema(
  {
    user: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    card_id: {
      type: String,
      required: true,
      unique: true,
    },
    brand: {
      type: String,
      enum: ["VISA", "MASTERCARD"],
      required: true,
    },
    currency: {
      type: String,
      default: "USD",
    },
    card_name: {
      type: String,
    },
    masked_pan: {
      type: String,
    },
    status: {
      type: String,
      enum: ["PENDING", "ACTIVE", "FROZEN", "TERMINATED", "FAILED"],
      default: "PENDING",
    },
    balance: {
      type: String,
      default: "0.00",
    },
    expiry: {
      type: String,
    },
    // KYC reference only — never store BVN, NIN, card_number, cvv
    kyc_submitted: {
      type: Boolean,
      default: false,
    },
  },
  { timestamps: true }
);

virtualCardSchema.index({ user: 1 });
virtualCardSchema.index({ card_id: 1 });

const VirtualCard = mongoose.model("VirtualCard", virtualCardSchema);
registerModel("VirtualCard", VirtualCard);
export default VirtualCard;
