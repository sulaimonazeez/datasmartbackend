// scripts/checkAirtime.js
import mongoose from "mongoose";
import dotenv from "dotenv";
dotenv.config();

import Purchase from "../models/PurchaseSchema.js";
import Balance from "../models/Balance.js";

async function run() {
  await mongoose.connect(process.env.MONGO_URI);

  const recent = await Purchase.find({ serviceType: "airtime" })
    .sort({ createdAt: -1 })
    .limit(10)
    .lean();

  for (const p of recent) {
    console.log({
      id: p._id,
      user: p.user,
      status: p.status,
      amount: p.amount,
      amountDebited: p.amountDebited,
      refundApplied: p.refundApplied,
      idempotencyKey: p.idempotencyKey,
      reference: p.reference,
      createdAt: p.createdAt,
      updatedAt: p.updatedAt,
    });
  }

  await mongoose.disconnect();
}

run().catch(console.error);