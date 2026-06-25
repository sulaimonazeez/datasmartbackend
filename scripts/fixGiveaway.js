// scripts/fixGiveaway.js
// Run once: node scripts/fixGiveaway.js
// Loads .env automatically, connects to MongoDB, patches all campaigns
// that are missing reward_type, then exits.

import "dotenv/config";
import mongoose from "mongoose";

const uri = process.env.MONGO_URI || process.env.MONGODB_URI;
if (!uri) {
  console.error("❌  No MONGO_URI found in .env");
  process.exit(1);
}

const campaignSchema = new mongoose.Schema({}, { strict: false, collection: "giveawaycampaigns" });
const Campaign = mongoose.model("Campaign", campaignSchema);

async function fix() {
  console.log("🔌  Connecting to MongoDB…");
  await mongoose.connect(uri);
  console.log("✅  Connected\n");

  // 1. Show all campaigns
  const all = await Campaign.find({}).lean();
  console.log(`📋  Found ${all.length} campaign(s):\n`);
  all.forEach((c, i) => {
    console.log(`  ${i + 1}. "${c.title}"`);
    console.log(`     status:      ${c.status}`);
    console.log(`     reward_type: ${c.reward_type || "❌ MISSING"}`);
    console.log(`     start_time:  ${c.start_time}`);
    console.log(`     end_time:    ${c.end_time}`);
    console.log("");
  });

  // 2. Patch missing reward_type
  const patchResult = await Campaign.updateMany(
    { reward_type: { $exists: false } },
    { $set: { reward_type: "WALLET_CREDIT" } }
  );
  console.log(`🔧  Patched ${patchResult.modifiedCount} campaign(s) with reward_type: WALLET_CREDIT`);

  // 3. Activate campaigns that are inactive but within valid time window
  const now = new Date();
  const activateResult = await Campaign.updateMany(
    {
      status:     "inactive",
      start_time: { $lte: now },
      end_time:   { $gte: now },
    },
    { $set: { status: "active" } }
  );
  console.log(`✅  Activated ${activateResult.modifiedCount} campaign(s) within valid time window`);

  // 4. Show final state
  const fixed = await Campaign.find({}).lean();
  console.log("\n📋  Final state:\n");
  fixed.forEach((c, i) => {
    console.log(`  ${i + 1}. "${c.title}"`);
    console.log(`     status:      ${c.status}`);
    console.log(`     reward_type: ${c.reward_type}`);
    console.log(`     start_time:  ${c.start_time}`);
    console.log(`     end_time:    ${c.end_time}`);
    console.log("");
  });

  await mongoose.disconnect();
  console.log("🎉  Done! Restart your server and the giveaway page should work.");
  process.exit(0);
}

fix().catch((err) => {
  console.error("❌  Error:", err.message);
  process.exit(1);
});
