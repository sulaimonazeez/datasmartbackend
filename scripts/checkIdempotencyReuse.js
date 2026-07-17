// scripts/checkIdempotencyReuse.js
import mongoose from "mongoose";
import dotenv from "dotenv";
dotenv.config();
import Purchase from "../models/PurchaseSchema.js";

async function run() {
  await mongoose.connect(process.env.MONGO_URI);

  // Find any idempotencyKey used more than once, across ANY user
  const dupes = await Purchase.aggregate([
    { $match: { idempotencyKey: { $exists: true, $ne: null } } },
    { $group: { _id: "$idempotencyKey", count: { $sum: 1 }, docs: { $push: { id: "$_id", user: "$user", status: "$status", amount: "$amount", createdAt: "$createdAt" } } } },
    { $match: { count: { $gt: 1 } } },
  ]);

  console.log("Duplicate idempotency keys found:", dupes.length);
  for (const d of dupes) {
    console.log(JSON.stringify(d, null, 2));
  }
  await mongoose.disconnect();
}
run().catch(console.error);