// scripts/generateVapidKeys.js
//
// Run this ONCE to generate your VAPID key pair.
// Never run it again — regenerating keys invalidates every existing
// push subscription (all users would need to re-subscribe).
//
// Usage:
//   node scripts/generateVapidKeys.js
//
// Then set the output values as environment variables:
//
//   Backend (Vercel / .env):
//     VAPID_PUBLIC_KEY=<publicKey>
//     VAPID_PRIVATE_KEY=<privateKey>
//     VAPID_SUBJECT=mailto:support@datasmart.com.ng
//
//   Frontend (Vercel / .env):
//     VITE_VAPID_PUBLIC_KEY=<publicKey>   ← same public key, different var name
//
// The public key is safe to expose in the browser bundle.
// The private key must NEVER be committed or exposed publicly.

import webpush from "web-push";

const keys = webpush.generateVAPIDKeys();

console.log("\n========================================");
console.log("  DataSmart VAPID Keys — Generated Once  ");
console.log("========================================\n");
console.log("Add these to your environment variables:\n");
console.log(`VAPID_PUBLIC_KEY=${keys.publicKey}`);
console.log(`VAPID_PRIVATE_KEY=${keys.privateKey}`);
console.log(`VAPID_SUBJECT=mailto:support@datasmart.com.ng`);
console.log(`\n--- Frontend (.env / Vercel) ---`);
console.log(`VITE_VAPID_PUBLIC_KEY=${keys.publicKey}`);
console.log("\n⚠️  IMPORTANT: Save these now. Do NOT run this script again.");
console.log("   Regenerating keys will invalidate all existing push subscriptions.");
console.log("   The private key is a secret — never commit it to git.\n");
