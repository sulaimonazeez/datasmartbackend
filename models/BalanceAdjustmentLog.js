import mongoose from "mongoose";
import { registerModel } from "../admin/adminRegistry.js";

const balanceAdjustmentLogSchema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    admin: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    amount: { type: Number, required: true }, // signed: +credit, -debit
    reason: { type: String, required: true, trim: true },
    balanceBefore: { type: Number, required: true },
    balanceAfter: { type: Number, required: true },
  },
  { timestamps: true }
);

const BalanceAdjustmentLog = mongoose.model("BalanceAdjustmentLog", balanceAdjustmentLogSchema);
registerModel("BalanceAdjustmentLog", BalanceAdjustmentLog);
export default BalanceAdjustmentLog;