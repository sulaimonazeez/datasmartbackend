// Self-test for Payvessel webhook signature verification.
//
//   node scripts/payvessel-webhook-selftest.mjs
//
// Spins up the same middleware chain server.js uses (raw capture ->
// express.json) and asserts that a webhook signed exactly the way
// Payvessel signs it verifies, that a forged one does not, and that
// normal JSON routes are unaffected.

import assert from "assert";
import crypto from "crypto";
import express from "express";
import {
  inspectPayvesselWebhook,
  verifyPayvesselSignature,
} from "../utils/payvesselWebhook.js";

const SECRET = "PVSECRET-selftest-key";
process.env.PAYVESSEL_SECRET_KEY = SECRET;

const WEBHOOK_PATHS = new Set(["/api/reseller/webhook/fund", "/api/payvessel/webhook"]);

const app = express();
app.use((req, res, next) => {
  if (!WEBHOOK_PATHS.has(req.path)) return next();
  const chunks = [];
  req.on("data", (c) => chunks.push(c));
  req.on("end", () => {
    const raw = Buffer.concat(chunks);
    req.rawBody = raw;
    req.body = raw;
    req._body = true;
    next();
  });
  req.on("error", next);
});
app.use(express.json({ limit: "8mb" }));

app.post("/api/payvessel/webhook", (req, res) => {
  const check = inspectPayvesselWebhook(req, { label: "SELFTEST", enforce: true });
  res.status(check.accepted ? 200 : 400).json({
    accepted: check.accepted,
    verified: check.verified,
    reason: check.reason,
    rawMatches: check.rawBody.toString(),
  });
});
app.post("/api/normal", (req, res) => res.json({ body: req.body }));

const server = app.listen(0);
const base = `http://127.0.0.1:${server.address().port}`;

// Payvessel sends pretty-printed JSON in its examples; the exact bytes are
// what matters, so use a body that JSON.stringify would NOT reproduce.
const body = '{\n  "transaction": {"reference": "REF-123"},\n  "order": {"amount": "1000.00"}\n}';
const signature = crypto.createHmac("sha512", SECRET).update(body).digest("hex");

const post = (path, payload, headers = {}) =>
  fetch(base + path, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: payload,
  }).then(async (r) => ({ status: r.status, json: await r.json() }));

let failures = 0;
const check = (name, fn) => {
  try {
    fn();
    console.log(`  ok  ${name}`);
  } catch (err) {
    failures++;
    console.error(`  FAIL ${name}: ${err.message}`);
  }
};

const valid = await post("/api/payvessel/webhook", body, {
  HTTP_PAYVESSEL_HTTP_SIGNATURE: signature,
});
check("valid signature over exact raw bytes is accepted", () => {
  assert.strictEqual(valid.status, 200);
  assert.strictEqual(valid.json.verified, true);
  assert.strictEqual(valid.json.rawMatches, body, "raw body must be byte-identical");
});

const forged = await post("/api/payvessel/webhook", body, {
  HTTP_PAYVESSEL_HTTP_SIGNATURE: crypto.randomBytes(64).toString("hex"),
});
check("forged signature is rejected when enforcing", () => {
  assert.strictEqual(forged.status, 400);
  assert.strictEqual(forged.json.reason, "signature_mismatch");
});

const unsigned = await post("/api/payvessel/webhook", body);
check("missing signature is rejected when enforcing", () => {
  assert.strictEqual(unsigned.status, 400);
  assert.strictEqual(unsigned.json.reason, "signature_missing");
});

const normal = await post("/api/normal", JSON.stringify({ a: 1 }));
check("non-webhook routes still parse JSON normally", () => {
  assert.strictEqual(normal.status, 200);
  assert.deepStrictEqual(normal.json.body, { a: 1 });
});

check("re-serialised body does not match the real signature", () => {
  const reSerialised = Buffer.from(JSON.stringify(JSON.parse(body)));
  assert.strictEqual(verifyPayvesselSignature(reSerialised, signature, SECRET), false);
});

check("uppercase signature hex still verifies", () => {
  assert.strictEqual(
    verifyPayvesselSignature(Buffer.from(body), signature.toUpperCase(), SECRET),
    true
  );
});

server.close();
console.log(failures ? `\n${failures} check(s) failed` : "\nAll checks passed");
process.exit(failures ? 1 : 0);
