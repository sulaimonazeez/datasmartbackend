// scripts/checkBalance.js
import mongoose from "mongoose";
import dotenv from "dotenv";
dotenv.config();
import Balance from "../models/Balance.js";

async function run() {
  await mongoose.connect(process.env.MONGO_URI);
  const bal = await Balance.findOne({ user: "6914bd5a67a00aa330beeb42" }).lean();
  console.log(bal);
  await mongoose.disconnect();
}
run().catch(console.error);