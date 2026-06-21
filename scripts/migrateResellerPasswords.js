/**
 * Run this ONCE from your project root:
 *   node scripts/migrateResellerPasswords.js
 *
 * It sets a temporary password on every reseller account that was
 * created before the email/password system was added.
 */
import dotenv   from "dotenv"; dotenv.config();
import mongoose from "mongoose";
import bcrypt   from "bcryptjs";
import crypto   from "crypto";

await mongoose.connect(process.env.MONGO_URI);
console.log("✅ Connected\n");

// Raw collection access — avoids schema conflicts
const col = mongoose.connection.collection("reselleraccounts");

const accounts = await col.find({ password: { $exists: false } }).toArray();

if (!accounts.length) {
  console.log("✅ All reseller accounts already have passwords. Nothing to do.");
  await mongoose.disconnect();
  process.exit(0);
}

console.log(`Found ${accounts.length} account(s) without a password:\n`);

for (const acct of accounts) {
  const tmp    = crypto.randomBytes(5).toString("hex"); // e.g. "a3f7b2c1d4"
  const hashed = await bcrypt.hash(tmp, 12);
  await col.updateOne({ _id: acct._id }, { $set: { password: hashed } });
  console.log(`  ✅ ${acct.email}  |  temp password: ${tmp}`);
}

console.log(`\nDone. Tell each reseller their temp password above.`);
console.log(`Ask them to immediately use Forgot Password to set their own.`);
await mongoose.disconnect();
