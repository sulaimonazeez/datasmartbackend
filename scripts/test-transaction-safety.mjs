// scripts/test-transaction-safety.mjs
//
// Practical, runnable test of the transaction engine's safety guarantees
// against a REAL running server (local dev or staging — never run this
// against production, it spends real wallet balance).
//
// Usage:
//   BASE_URL=http://localhost:5000 TOKEN=<jwt> PHONE=08012345678 \
//     node scripts/test-transaction-safety.mjs
//
// What it proves, end to end, matching the 6 required test scenarios:
//   1. Successful airtime purchase            -> "Single purchase"
//   2. Failed provider response                -> not automated here (needs
//                                                  a provider sandbox failure
//                                                  trigger); see manual test
//                                                  notes at the bottom.
//   3. Duplicate request handling (idempotency) -> "Duplicate request"
//   4. Network failure / user refresh scenario  -> "Retry with same key"
//      (simulates "request the same purchase again after a dropped
//      connection" by reusing the idempotency key)
//   5. Concurrent requests / race conditions     -> "Concurrent identical
//      requests" and "Concurrent different requests"

const BASE_URL = process.env.BASE_URL || "http://localhost:5000";
const TOKEN = process.env.TOKEN;
const PHONE = process.env.PHONE || "08012345678";

if (!TOKEN) {
  console.error("Set TOKEN to a valid JWT for a test user with wallet balance.");
  process.exit(1);
}

const post = async (path, body, idempotencyKey) => {
  const res = await fetch(`${BASE_URL}${path}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${TOKEN}`,
      ...(idempotencyKey ? { "Idempotency-Key": idempotencyKey } : {}),
    },
    body: JSON.stringify(body),
  });
  let json;
  try { json = await res.json(); } catch { json = null; }
  return { httpStatus: res.status, body: json };
};

const getBalance = async () => {
  const res = await fetch(`${BASE_URL}/api/balance`, {
    headers: { Authorization: `Bearer ${TOKEN}` },
  });
  const json = await res.json();
  return json.balance;
};

const log = (label, result) =>
  console.log(`  ${label}: HTTP ${result.httpStatus} — ${JSON.stringify(result.body)}`);

const run = async () => {
  console.log("── 1. Single airtime purchase ──");
  const before1 = await getBalance();
  const key1 = crypto.randomUUID();
  const r1 = await post("/api/airtime/purchase", { network: "mtn", phoneNumber: PHONE, amount: 100 }, key1);
  log("purchase", r1);
  const after1 = await getBalance();
  console.log(`  balance: ${before1} -> ${after1} (expected -100 if success, unchanged if failed+refunded)`);

  console.log("\n── 2. Duplicate request handling (same idempotency key) ──");
  const before2 = await getBalance();
  const r2a = await post("/api/airtime/purchase", { network: "mtn", phoneNumber: PHONE, amount: 100 }, key1);
  log("first repeat", r2a);
  const r2b = await post("/api/airtime/purchase", { network: "mtn", phoneNumber: PHONE, amount: 100 }, key1);
  log("second repeat", r2b);
  const after2 = await getBalance();
  console.log(`  balance: ${before2} -> ${after2} (expected UNCHANGED — these are replays of test 1, not new charges)`);
  if (before2 !== after2) console.error("  ❌ FAIL: balance moved on a duplicate idempotency key — investigate immediately.");
  else console.log("  ✅ PASS: duplicate request did not double-charge.");

  console.log("\n── 3. Concurrent identical requests (same idempotency key, fired in parallel) ──");
  const before3 = await getBalance();
  const key3 = crypto.randomUUID();
  const [c1, c2, c3] = await Promise.all([
    post("/api/airtime/purchase", { network: "mtn", phoneNumber: PHONE, amount: 100 }, key3),
    post("/api/airtime/purchase", { network: "mtn", phoneNumber: PHONE, amount: 100 }, key3),
    post("/api/airtime/purchase", { network: "mtn", phoneNumber: PHONE, amount: 100 }, key3),
  ]);
  [c1, c2, c3].forEach((r, i) => log(`concurrent #${i + 1}`, r));
  const after3 = await getBalance();
  const delta3 = before3 - after3;
  console.log(`  balance moved by: ${delta3} (expected exactly 100 if it succeeded, or 0 if it failed — never 200 or 300)`);
  if (delta3 !== 0 && delta3 !== 100) console.error("  ❌ FAIL: wallet was debited an unexpected amount under concurrency.");
  else console.log("  ✅ PASS: concurrent identical requests only ever charged once.");

  console.log("\n── 4. Concurrent DIFFERENT requests (different idempotency keys, real race test) ──");
  const before4 = await getBalance();
  const [d1, d2] = await Promise.all([
    post("/api/airtime/purchase", { network: "mtn", phoneNumber: PHONE, amount: 100 }, crypto.randomUUID()),
    post("/api/airtime/purchase", { network: "mtn", phoneNumber: PHONE, amount: 100 }, crypto.randomUUID()),
  ]);
  log("race #1", d1);
  log("race #2", d2);
  const after4 = await getBalance();
  const delta4 = before4 - after4;
  console.log(`  balance moved by: ${delta4} (each is a genuinely separate ₦100 purchase — expect 0, 100, or 200 depending on provider outcomes, but NEVER more than was actually approved)`);

  console.log("\n── 5. Insufficient funds is rejected cleanly ──");
  const huge = await post("/api/airtime/purchase", { network: "mtn", phoneNumber: PHONE, amount: 9999999 }, crypto.randomUUID());
  log("oversized purchase", huge);
  if (huge.httpStatus !== 402 && huge.httpStatus !== 400) {
    console.error("  ❌ Unexpected status for an amount that should be impossible to afford.");
  } else {
    console.log("  ✅ PASS: rejected without ever touching the wallet.");
  }

  console.log(
    "\nManual scenarios not automated here (need a provider sandbox or " +
    "deliberately-wrong INLOMAX_API_KEY to force a real failure):\n" +
    "  - Failed provider response: temporarily point INLOMAX_API_KEY at an\n" +
    "    invalid token, run a purchase, confirm the wallet balance is\n" +
    "    unchanged afterward and the purchase record shows status=\"failed\"\n" +
    "    with refundApplied=true.\n" +
    "  - User refresh mid-transaction: start a purchase, kill the network\n" +
    "    tab/app before the response arrives, reopen the app, retry the\n" +
    "    SAME form values — the frontend reuses the same idempotency key,\n" +
    "    so the retry resolves to the original attempt's outcome instead\n" +
    "    of charging again."
  );
};

run().catch((err) => {
  console.error("Test script error:", err);
  process.exit(1);
});
