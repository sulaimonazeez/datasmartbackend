// paystar-sdk.js
// Drop this file in your project. No "id" of any kind is ever needed —
// your apiKey + apiSecret are the only identity PayStar needs.
//
// IMPORTANT: `serviceId` for data/cable is NOT a slug you write yourself
// (it is NOT "MTN-1GB" or similar). It's an opaque code from our upstream
// provider's catalog, only available by calling getPlans() first. Use
// buyDataByNetwork() below if you just want "give this customer an MTN
// plan" without juggling serviceId yourself.
//
// Usage (this is the "single line" integration):
//
//   const paystar = createPaystarClient({ apiKey, apiSecret });
//   const result = await paystar.buyDataByNetwork("MTN", "08011111111", "500MB - 30 Days");
//
// Everything else (signing, timestamps, idempotency keys, plan lookup) is handled inside.

import crypto from "crypto";
import { randomUUID } from "crypto";

export function createPaystarClient({
  apiKey,
  apiSecret,
  baseUrl = "https://paystar.com.ng/api/reseller/v1",
}) {
  if (!apiKey || !apiSecret) {
    throw new Error("createPaystarClient requires { apiKey, apiSecret }");
  }

  function sign(timestamp, body) {
    const bodyHash = crypto.createHash("sha256").update(JSON.stringify(body)).digest("hex");
    const payload = `${apiKey}:${timestamp}:${bodyHash}`;
    const signingKey = crypto.createHash("sha256").update(apiSecret).digest("hex");
    return crypto.createHmac("sha256", signingKey).update(payload).digest("hex");
  }

  async function request(method, path, body = {}) {
    const timestamp = Math.floor(Date.now() / 1000).toString();
    const res = await fetch(`${baseUrl}${path}`, {
      method,
      headers: {
        "Content-Type": "application/json",
        "x-api-key": apiKey,
        "x-timestamp": timestamp,
        "x-paystar-signature": sign(timestamp, body),
      },
      body: method === "GET" ? undefined : JSON.stringify(body),
    });

    const json = await res.json().catch(() => ({}));
    if (!res.ok && !json.idempotent) {
      const err = new Error(json.message || `PayStar request failed (${res.status})`);
      err.code = json.error?.code || null;
      err.status = res.status;
      err.response = json;
      throw err;
    }
    return json;
  }

  return {
    // GET /v1/balance
    getBalance: () => request("GET", "/balance"),

    // GET /v1/plans?type=data&network=MTN
    getPlans: (type, network) =>
      request("GET", `/plans?type=${type}${network ? `&network=${network}` : ""}`),

    // POST /v1/data — one line, but you DO need a valid serviceId from getPlans().
    buyData: (serviceId, phoneNumber, idempotencyKey = randomUUID()) =>
      request("POST", "/data", { serviceId, phoneNumber, idempotencyKey }),

    // Truly one line for the common case: "give this customer an MTN plan
    // matching this label". Looks up the current (opaque) serviceId for you
    // so you never have to handle it directly.
    //   await paystar.buyDataByNetwork("MTN", "08011111111", "500MB - 30 Days")
    buyDataByNetwork: async (network, phoneNumber, dataPlanLabel, idempotencyKey = randomUUID()) => {
      const plans = await request("GET", `/plans?type=data&network=${network}`);
      const plan = plans.data.find((p) => p.dataPlan === dataPlanLabel) || plans.data[0];
      if (!plan) throw new Error(`No ${network} plans currently available`);
      return request("POST", "/data", { serviceId: plan.serviceID, phoneNumber, idempotencyKey });
    },

    // POST /v1/airtime — paystar.buyAirtime("mtn", phoneNumber, 500)
    buyAirtime: (network, phoneNumber, amount, idempotencyKey = randomUUID()) =>
      request("POST", "/airtime", { network, phoneNumber, amount, idempotencyKey }),

    // POST /v1/cable — paystar.buyCable(serviceID, cardNumber)
    buyCable: (serviceID, cardNumber, idempotencyKey = randomUUID()) =>
      request("POST", "/cable", { serviceID, cardNumber, idempotencyKey }),

    // GET /v1/transactions?page=1&limit=20
    getTransactions: (query = {}) =>
      request("GET", `/transactions?${new URLSearchParams(query).toString()}`),

    // GET /v1/dashboard
    getDashboard: () => request("GET", "/dashboard"),

    // PUT /v1/pricing
    setPricing: (rules) => request("PUT", "/pricing", { rules }),
  };
}

// ─────────────────────────────────────────────────────────────
// Example — this is genuinely the whole integration:
//
// import { createPaystarClient } from "./paystar-sdk.js";
//
// const paystar = createPaystarClient({
//   apiKey: process.env.PAYSTAR_API_KEY,
//   apiSecret: process.env.PAYSTAR_API_SECRET,
// });
//
// const result = await paystar.buyData("MTN-500MB-30", "08011111111");
// ─────────────────────────────────────────────────────────────
