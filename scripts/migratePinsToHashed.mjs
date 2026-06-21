// scripts/migratePinsToHashed.mjs
//
// One-time migration: converts every existing Pin document's plaintext
// `pin` field to a bcrypt `pinHash`, then drops the old field.
//
// Run this ONCE, against your real database, BEFORE deploying the new
// pinController.js / pinSetController.js / pinUpdateController.js / the
// new PinModel.js schema. The old and new controllers are not
// compatible with each other's storage shape — don't run both versions
// against the same data at the same time.
//
// Usage (reads MONGO_URI from your existing .env automatically, same
// as the rest of the app — no need to pass anything manually):
//   node scripts/migratePinsToHashed.mjs
//
// Safe to re-run: documents that already have a pinHash (no plaintext
// pin field left) are skipped.

import mongoose from "mongoose";
import bcrypt from "bcryptjs";
import dotenv from "dotenv";

dotenv.config();

// Matches the variable name actually used in config/db.js. MONGODB_URI
// is also accepted as a fallback in case it's set that way in some
// environments (e.g. Vercel project settings).
const MONGO_URI = process.env.MONGO_URI || process.env.MONGODB_URI;

if (!MONGO_URI) {
  console.error("MONGO_URI is not set (checked .env and environment). Aborting — refusing to guess.");
  process.exit(1);
}

// Raw collection access, bypassing the (already-updated) PinModel schema,
// since that schema no longer even declares the plaintext `pin` field.
async function migrate() {
  await mongoose.connect(MONGO_URI);
  const db = mongoose.connection.db;
  const collection = db.collection("pins");

  const cursor = collection.find({ pin: { $exists: true } });
  let migrated = 0;
  let skipped = 0;

  for await (const doc of cursor) {
    if (!doc.pin) {
      skipped++;
      continue;
    }
    const pinHash = await bcrypt.hash(String(doc.pin), 10);
    await collection.updateOne(
      { _id: doc._id },
      { $set: { pinHash }, $unset: { pin: "" } }
    );
    migrated++;
  }

  console.log(`Migration complete. Migrated: ${migrated}, skipped (no pin value): ${skipped}`);
  console.log(
    "Note: any user still on the old default PIN \"1234\" now has that exact " +
    "value hashed and preserved — the migration does not force a reset. " +
    "Consider whether you want to prompt those users to change their PIN " +
    "separately, since \"1234\" was never something they chose themselves."
  );

  await mongoose.disconnect();
}

migrate().catch((err) => {
  console.error("Migration failed:", err);
  process.exit(1);
});
