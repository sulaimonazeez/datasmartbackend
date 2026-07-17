// scripts/inspectOne.js
import mongoose from "mongoose";
import dotenv from "dotenv";
dotenv.config();
import Purchase from "../models/PurchaseSchema.js";

async function run() {
  await mongoose.connect(process.env.MONGO_URI);

  // Replace with the actual purchase _id or reference for the incident
  const doc = await Purchase.findOne({ /* reference: "..." or _id: "..." */ }).lean();
  console.log(JSON.stringify(doc, null, 2));

  await mongoose.disconnect();
}
run().catch(console.error);