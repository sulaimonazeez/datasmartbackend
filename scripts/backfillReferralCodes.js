/**
 * Run this ONCE from your project root, after deploying the Phase 1
 * referral changes:
 *   node scripts/backfillReferralCodes.js
 *
 * Populates `referralCode` on every existing user using the same
 * sha256(userId) algorithm the rest of the referral system already
 * relies on — so codes already shared by existing users via the old
 * on-the-fly computation keep working unchanged, just indexed now.
 *
 * Safe to re-run: only touches users where referralCode doesn't exist yet.
 */
import dotenv from "dotenv"; dotenv.config();
import mongoose from "mongoose";
import crypto from "crypto";

await mongoose.connect(process.env.MONGO_URI);
console.log("✅ Connected\n");

// Raw collection access — avoids loading the full User model/hooks,
// matches the convention in scripts/migrateResellerPasswords.js
const col = mongoose.connection.collection("users");

const users = await col.find({ referralCode: { $exists: false } }).project({ _id: 1 }).toArray();

if (!users.length) {
  console.log("✅ All users already have a referralCode. Nothing to do.");
  await mongoose.disconnect();
  process.exit(0);
}

console.log(`Found ${users.length} user(s) without a referralCode.\n`);

let updated = 0;
for (const user of users) {
  const code = crypto
    .createHash("sha256")
    .update(user._id.toString())
    .digest("hex")
    .slice(0, 8)
    .toUpperCase();

  try {
    await col.updateOne({ _id: user._id }, { $set: { referralCode: code } });
    updated++;
  } catch (err) {
    // Astronomically unlikely (8-char hex collision), but don't let one
    // bad row kill the whole backfill.
    console.error(`⚠️  Failed to set referralCode for ${user._id}:`, err.message);
  }
}

console.log(`\n✅ Backfilled ${updated}/${users.length} users.`);
await mongoose.disconnect();
process.exit(0);
