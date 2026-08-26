// scripts/testPayvesselWebhook.mjs
//
// One-off manual test — NOT part of the app.
// Builds a realistic Payvessel deposit payload, signs it with the real
// HMAC secret, and POSTs it to the local webhook endpoint. Use this to
// verify the full chain: webhook -> signature check -> credit -> publish
// -> Supabase -> connected browser tab, without moving real money.
//
// Run with: node scripts/testPayvesselWebhook.mjs

import crypto from "crypto";
import "dotenv/config";

const SECRET = process.env.PAYVSSEL_SECRETKEY || process.env.PAYVESSEL_SECRET_KEY || "";
const TARGET_URL = "http://localhost:5000/api/payvessel/webhook";
const TEST_EMAIL = "olaniyisulaimon221@gmail.com";

if (!SECRET) {
  console.error("No Payvessel secret found in env — aborting.");
  process.exit(1);
}

const reference = `TEST-${Date.now()}`;

const payload = {
  order: {
    amount: 500,
    settlement_amount: 490,
    fee: 10,
    description: "Test deposit (manual realtime verification)",
  },
  transaction: {
    reference,
    created_at: new Date().toISOString(),
  },
  customer: {
    email: TEST_EMAIL,
  },
};

const rawBody = JSON.stringify(payload);

const signature = crypto.createHmac("sha512", SECRET).update(rawBody).digest("hex");

console.log("Reference:", reference);
console.log("Signature:", signature.slice(0, 16) + "...");
console.log("Posting to:", TARGET_URL);

const res = await fetch(TARGET_URL, {
  method: "POST",
  headers: {
    "Content-Type": "application/json",
    "http_payvessel_http_signature": signature,
  },
  body: rawBody,
});

const text = await res.text();
console.log("Status:", res.status);
console.log("Response:", text);
