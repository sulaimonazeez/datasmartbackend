// scripts/findIncident.js
import mongoose from "mongoose";
import dotenv from "dotenv";
dotenv.config();
import Purchase from "../models/PurchaseSchema.js";

async function run() {
  await mongoose.connect(process.env.MONGO_URI);

  const docs = await Purchase.find({ phone: "08156204936" })
    .sort({ createdAt: -1 })
    .limit(10)
    .lean();

  console.log(`Found ${docs.length} purchase(s) for this number`);
  for (const d of docs) console.log(JSON.stringify(d, null, 2));

  await mongoose.disconnect();
}
run().catch(console.error);