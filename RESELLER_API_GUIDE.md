# PayStar Reseller API — Developer Documentation

Integrate PayStar VTU (data, airtime, cable) into your own app in under 10 minutes.

---

## 1. Quick Start

```
Base URL: https://paystar.com.ng/api/reseller
```

Three steps:
1. Register a reseller account → get an `apiKey` and `apiSecret`.
2. Wait for admin approval (`status: "active"`).
3. Sign every request to `/v1/*` with your key + secret.

---

## 2. Authentication

### 2.1 Register

```http
POST /api/reseller/auth/register
Content-Type: application/json

{
  "businessName": "MyVTU Ltd",
  "ownerName": "John Doe",
  "email": "john@myvtu.com",
  "phone": "08012345678",
  "password": "a-strong-password-8chars+"
}
```

```json
{
  "success": true,
  "message": "Account created successfully. Awaiting admin approval.",
  "token": "<jwt>",
  "reseller": {
    "id": "664abc...",
    "businessName": "MyVTU Ltd",
    "status": "pending",
    "walletBalance": 0,
    "virtualAccount": null
  }
}
```

Your `apiKey`/`apiSecret` pair is generated at the same time. Retrieve it from the dashboard (`GET /auth/me` → `GET /auth/keys` shows the prefix only; the full secret is shown **once**, at generation or rotation — store it immediately, it cannot be recovered later).

Your account starts as `pending`. API calls to `/v1/*` will return `403` until a PayStar admin sets it to `active`.

### 2.2 Sign every `/v1/*` request

Every request needs three headers:

| Header | Value |
|---|---|
| `x-api-key` | Your `apiKey` |
| `x-timestamp` | Current Unix time, in **seconds** |
| `x-paystar-signature` | HMAC-SHA256 signature (below) |

**Important — read this carefully.** PayStar does not store your raw secret, only a hash of it. Because of that, you sign with `sha256(apiSecret)` as the HMAC key — **not the raw secret itself.** This is different from most "sign with your API secret" examples you may have seen elsewhere. Get this one detail right and everything else works.

```js
const crypto = require("crypto");

function signRequest(apiKey, apiSecret, timestamp, body) {
  // 1. Hash the request body
  const bodyHash = crypto.createHash("sha256")
    .update(JSON.stringify(body))
    .digest("hex");

  // 2. Build the string to sign
  const payload = `${apiKey}:${timestamp}:${bodyHash}`;

  // 3. Derive the signing key: sha256(apiSecret) — NOT the raw secret
  const signingKey = crypto.createHash("sha256")
    .update(apiSecret)
    .digest("hex");

  // 4. HMAC-SHA256 the payload with the derived signing key
  return crypto.createHmac("sha256", signingKey)
    .update(payload)
    .digest("hex");
}

const timestamp = Math.floor(Date.now() / 1000).toString();
const body = {
  serviceId: "MTN-1GB",
  phoneNumber: "08011111111",
  idempotencyKey: "f47ac10b-58cc-4372-a567-0e02b2c3d479",
};
const signature = signRequest(API_KEY, API_SECRET, timestamp, body);

await fetch("https://paystar.com.ng/api/reseller/v1/data", {
  method: "POST",
  headers: {
    "Content-Type": "application/json",
    "x-api-key": API_KEY,
    "x-timestamp": timestamp,
    "x-paystar-signature": signature,
  },
  body: JSON.stringify(body),
});
```

Requests with a timestamp more than **5 minutes** off the server clock are rejected (replay protection) — sync your server clock with NTP if you see unexpected `401`s.

### 2.3 Rotate your key

```http
POST /api/reseller/auth/rotate-key
Authorization: Bearer <jwt>   (or the reseller_token cookie)
```

The old key remains valid for **10 minutes** after rotation so you can deploy the new one without downtime. The new `apiSecret` is shown once in the response — save it immediately.

---

## 3. Idempotency

Every mutating `POST` (`/data`, `/airtime`, `/cable`) requires `idempotencyKey` in the body.

- Generate a unique key **per logical purchase attempt**, not per HTTP retry.
- If a request times out or you're unsure whether it landed, retry with the **same** `idempotencyKey`. You'll get the original result back — never a double charge.
- Use a UUID v4:

```js
const { v4: uuidv4 } = require("uuid");
const idempotencyKey = uuidv4();
```

---

## 4. Endpoints

All endpoints below are under `/api/reseller/v1` and require the signed headers from §2.2.

### Balance
```http
GET /v1/balance
```
```json
{ "success": true, "data": { "balance": 15230.5, "totalProfit": 4210, "currency": "NGN" } }
```

### Plans
```http
GET /v1/plans?type=data&network=MTN
GET /v1/plans?type=cable
```
```json
{
  "success": true,
  "count": 1,
  "data": [
    { "serviceID": "207", "network": "MTN", "dataPlan": "500MB - 30 Days",
      "baseCost": 97, "resellerPrice": 117, "currency": "NGN" }
  ]
}
```
`serviceID` here (`"207"`) is an opaque code from our upstream provider — it is **not** a format you can predict (it isn't always `"MTN-500MB-30"` or anything human-readable). Always read it from this response; never hardcode it.
`resellerPrice` already includes your configured markup (§5).

### Buy data
```http
POST /v1/data
{ "serviceId": "<serviceID from GET /v1/plans>", "phoneNumber": "08011111111", "idempotencyKey": "<uuid>" }
```
**`serviceId` is not something you construct or guess.** It is the exact `serviceID` field returned by `GET /v1/plans` for the plan you want — an opaque code we sync from our upstream provider, not a human-readable slug. Plans (and their `serviceID` values) can change when our catalog resyncs, so:
- Always call `GET /v1/plans` to get current, valid codes — don't hardcode one from a previous response.
- If you cache plan lists for your own UI, refresh that cache at least daily, and treat a `404 Plan not found` as a signal to refetch `/plans` rather than retry the same `serviceId`.

### Buy airtime
```http
POST /v1/airtime
{ "network": "mtn", "phoneNumber": "08011111111", "amount": 500, "idempotencyKey": "<uuid>" }
```
`network`: `mtn` | `airtel` | `glo` | `9mobile`. Minimum amount ₦50.

### Buy cable
```http
POST /v1/cable
{ "serviceID": "<serviceID from GET /v1/plans?type=cable>", "cardNumber": "1234567890", "idempotencyKey": "<uuid>" }
```
Same rule as data above: `serviceID` comes only from `GET /v1/plans?type=cable`, never hardcoded.

All three return:
```json
{ "success": true, "status": "SUCCESS", "message": "Completed",
  "reference": "RS-DATA-...", "providerReference": "..." }
```

### Transaction history
```http
GET /v1/transactions?page=1&limit=20&status=success&serviceType=data
```

### Dashboard summary
```http
GET /v1/dashboard
```
Returns wallet balance, last-30-day volume/profit, status breakdown, and your 10 most recent transactions.

### Set pricing (markup)
```http
PUT /v1/pricing
{
  "rules": [
    { "serviceType": "data",    "flatMarkup": 20,  "percentMarkup": 0 },
    { "serviceType": "airtime", "flatMarkup": 0,   "percentMarkup": 2 },
    { "serviceType": "cable",   "flatMarkup": 100, "percentMarkup": 0 }
  ]
}
```
`flatMarkup` is added in Naira; `percentMarkup` is a percentage (0–100) of the base provider cost. Both can be combined. Rules are upserted per `serviceType` — sending one rule leaves the others untouched.

---

## 5. How pricing works

For every purchase: `amountCharged = baseCost + flatMarkup + (percentMarkup / 100) × baseCost`, rounded to 2 decimal places. Your profit on a successful transaction is `amountCharged - baseCost`, credited to `totalProfit` only when the transaction succeeds.

---

## 6. Transaction statuses

| Status | Meaning | Wallet effect |
|---|---|---|
| `SUCCESS` | Delivered | Debited, profit credited |
| `PENDING` | Provider still processing | Debited, holds until resolved — listen for the webhook or poll `GET /v1/transactions` |
| `FAILED` | Did not go through | Automatically refunded |

`PENDING` transactions resolve asynchronously. If you've configured a webhook URL (§8), you'll be notified the moment it resolves — otherwise poll.

---

## 7. Errors

| HTTP | `error.code` | Meaning |
|---|---|---|
| 400 | `BAD_REQUEST` | Missing/invalid fields |
| 401 | `INVALID_SIGNATURE` | Bad API key or signature — check §2.2 |
| 402 | `INSUFFICIENT_BALANCE` | Wallet balance too low |
| 403 | `ACCOUNT_SUSPENDED` | Account suspended/blocked/pending — contact support |
| 404 | `NOT_FOUND` | Plan/resource not found |
| 409 | `DUPLICATE_REQUEST` | Same `idempotencyKey` already processed — `data` holds the original result |
| 429 | `RATE_LIMITED` | More than 60 requests/min — back off and retry |
| 500 | `SERVER_ERROR` | Something went wrong on our end — safe to retry with the **same** `idempotencyKey` |

Error responses follow the standard envelope:
```json
{ "success": false, "message": "Insufficient wallet balance", "error": { "code": "INSUFFICIENT_BALANCE" }, "data": null }
```

---

## 8. Webhooks (transaction status updates)

Configure a webhook URL from your dashboard to be notified when a `PENDING` transaction resolves, instead of polling.

PayStar will `POST` to your URL:
```json
{
  "event": "transaction.updated",
  "data": { "reference": "RS-DATA-...", "status": "SUCCESS", "providerReference": "...", "amountCharged": 117 }
}
```

Headers: `x-timestamp`, `x-paystar-signature` — verified the same way as your own webhook receivers should be (HMAC-SHA256 over the raw body, same 5-minute replay window). Respond `200` quickly; PayStar retries on non-200 with backoff.

---

## 9. Wallet funding

Fund your wallet via the dedicated virtual account number shown in your dashboard (`GET /auth/me`) — any bank transfer to that account credits your wallet automatically, typically within seconds. You do not call any endpoint yourself; PayStar's payment processor notifies us directly.

---

## 10. Rate limits

60 requests/minute per reseller across all `/v1/*` endpoints. The `429` response includes `retryAfter` in seconds.

---

## 11. Full integration example

```js
const crypto = require("crypto");
const { v4: uuidv4 } = require("uuid");

const BASE_URL = "https://paystar.com.ng/api/reseller/v1";
const API_KEY = process.env.PAYSTAR_API_KEY;
const API_SECRET = process.env.PAYSTAR_API_SECRET;

function sign(timestamp, body) {
  const bodyHash = crypto.createHash("sha256").update(JSON.stringify(body)).digest("hex");
  const payload = `${API_KEY}:${timestamp}:${bodyHash}`;
  const signingKey = crypto.createHash("sha256").update(API_SECRET).digest("hex");
  return crypto.createHmac("sha256", signingKey).update(payload).digest("hex");
}

async function paystarRequest(method, path, body = null) {
  const timestamp = Math.floor(Date.now() / 1000).toString();
  const payload = body || {};
  const res = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      "Content-Type": "application/json",
      "x-api-key": API_KEY,
      "x-timestamp": timestamp,
      "x-paystar-signature": sign(timestamp, payload),
    },
    body: method === "GET" ? undefined : JSON.stringify(payload),
  });
  return res.json();
}

async function buyDataForCustomer(network, phoneNumber) {
  // Never hardcode serviceId — always look it up by network from current plans.
  const plans = await paystarRequest("GET", `/plans?type=data&network=${network}`);
  const plan = plans.data[0]; // pick whichever plan matches what your customer selected
  if (!plan) throw new Error(`No ${network} plans currently available`);

  return paystarRequest("POST", "/data", {
    serviceId: plan.serviceID, // the exact code from /plans — opaque, not guessable
    phoneNumber,
    idempotencyKey: uuidv4(),
  });
}

(async () => {
  const balance = await paystarRequest("GET", "/balance");
  console.log("Balance:", balance.data.balance);

  const purchase = await buyDataForCustomer("MTN", "08011111111");
  console.log("Purchase:", purchase.status, purchase.reference);
})();
```

---

## 12. Support

Account stuck in `pending`? Contact support with your registered email — approval typically completes within 24 hours. For signature errors, double-check §2.2 step 3 (the `sha256(secret)`-as-key detail) before anything else; it's the most common integration mistake.
