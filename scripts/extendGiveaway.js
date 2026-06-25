// scripts/extendGiveaway.js
// Extends the end_time of your active/recent campaign by 7 days
// Run: node scripts/extendGiveaway.js

import "dotenv/config";
import mongoose from "mongoose";

const uri = process.env.MONGO_URI || process.env.MONGODB_URI;
await mongoose.connect(uri);

const Campaign = mongoose.model("Campaign", new mongoose.Schema({}, { strict: false, collection: "giveawaycampaigns" }));

const newEndTime = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000); // 7 days from now

const result = await Campaign.updateMany(
  {},
  {
    $set: {
      end_time: newEndTime,
      status: "active",
    },
  }
);

console.log(`✅ Updated ${result.modifiedCount} campaign(s)`);
console.log(`   New end_time: ${newEndTime.toLocaleString("en-NG", { timeZone: "Africa/Lagos" })} WAT`);

await mongoose.disconnect();
console.log("🎉 Done! Go check the giveaway page now.");
process.exit(0);
