// scripts/testRealtime.mjs
//
// One-off manual verification script — NOT part of the app.
// Subscribes to a test channel, then publishes to it, and confirms the
// message actually arrives. Run with:
//   node scripts/testRealtime.mjs
//
// Uses the service-role client directly (bypasses RLS entirely, same as
// production publishing does) so this only proves the Supabase project
// + credentials + Broadcast transport actually work end-to-end.
// It does NOT test the RLS policy or the per-user JWT auth — that needs
// a separate check once the frontend exists.

import "dotenv/config";
import { supabase, enabled } from "../services/realtime/client.js";

if (!enabled) {
  console.error("Realtime not enabled — check SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY in .env");
  process.exit(1);
}

const TEST_TOPIC = "test:roundtrip";

const channel = supabase.channel(TEST_TOPIC, { config: { broadcast: { self: true } } });

let received = false;

channel
  .on("broadcast", { event: "balance" }, (msg) => {
    received = true;
    console.log("✅ RECEIVED:", JSON.stringify(msg.payload));
  })
  .subscribe(async (status) => {
    if (status === "SUBSCRIBED") {
      console.log(`Subscribed to ${TEST_TOPIC}, publishing test message...`);

      const result = await channel.send({
        type: "broadcast",
        event: "balance",
        payload: { balance: 12345.67, test: true },
      });

      console.log("Publish call returned:", result);

      setTimeout(() => {
        if (!received) {
          console.error("❌ FAILED — message never arrived within 3s");
          process.exit(1);
        } else {
          console.log("✅ Round trip confirmed — Supabase Realtime is working.");
          process.exit(0);
        }
      }, 3000);
    }
  });
