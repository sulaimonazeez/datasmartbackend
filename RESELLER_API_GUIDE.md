# PayStar Reseller API — Integration Guide

## Base URL
```
https://paystar.com.ng/api
```

---

## Step 1 — Register

```http
POST /api/reseller/auth/register
Content-Type: application/json

{
  "businessName": "MyVTU Ltd",
  "ownerName": "John Doe",
  "email": "john@myvtu.com",
  "phone": "08012345678"
}
```

**Response:**
```json
{
  "success": true,
  "resellerId": "664abc...",
  "credentials": {
    "apiKey": "psk_a1b2c3d4...",
    "apiSecret": "pss_e5f6g7h8...",
    "keyPrefix": "psk_a1b2c3"
  }
}
```

⚠️ **Save `apiKey` and `apiSecret` immediately — the secret is never shown again.**

Your account starts as `pending`. A PayStar admin must activate it before API calls work.

---

## Step 2 — Sign Every Request

Every request to `/api/reseller/v1/*` requires three headers:

| Header | Value |
|---|---|
| `x-api-key` | Your `apiKey` |
| `x-timestamp` | Current Unix time in **seconds** |
| `x-paystar-signature` | HMAC-SHA256 signature (see below) |

### How to compute the signature

```js
const crypto = require("crypto");

function signRequest(apiKey, apiSecret, timestamp, body) {
  // 1. Hash the request body
  const bodyHash = crypto
    .createHash("sha256")
    .update(JSON.stringify(body))
    .digest("hex");

  // 2. Build the payload string
  const payload = `${apiKey}:${timestamp}:${bodyHash}`;

  // 3. HMAC-SHA256 sign with your secret
  // NOTE: PayStar stores hash(secret) internally.
  // You sign with hash(secret) — NOT the raw secret.
  const secretHash = crypto
    .createHash("sha256")
    .update(apiSecret)
    .digest("hex");

  return crypto
    .createHmac("sha256", secretHash)
    .update(payload)
    .digest("hex");
}

// Usage
const timestamp = Math.floor(Date.now() / 1000).toString();
const body = { serviceId: "MTN-1GB", phoneNumber: "08011111111", idempotencyKey: "req_abc123" };
const sig = signRequest("psk_a1b2...", "pss_e5f6...", timestamp, body);

fetch("https://paystar.com.ng/api/reseller/v1/data", {
  method: "POST",
  headers: {
    "Content-Type": "application/json",
    "x-api-key": "psk_a1b2...",
    "x-timestamp": timestamp,
    "x-paystar-signature": sig,
  },
  body: JSON.stringify(body),
});
```

---

## Idempotency Keys

Every `POST` transaction endpoint requires an `idempotencyKey` in the body.

- Generate a unique key per request (UUID v4 recommended).
- If you retry a failed network call with the **same key**, you get the original result — no double charge.
- Keys must be unique per reseller. Use: `uuid()`, `nanoid()`, or `Date.now() + random`.

```js
const { v4: uuidv4 } = require("uuid");
const idempotencyKey = uuidv4(); // "f47ac10b-58cc-4372-a567-0e02b2c3d479"
```

---

## Endpoints

### Balance
```http
GET /api/reseller/v1/balance
```

### Plans
```http
GET /api/reseller/v1/plans?type=data&network=MTN
GET /api/reseller/v1/plans?type=cable
```

### Buy Data
```http
POST /api/reseller/v1/data

{
  "serviceId": "MTN-500MB-30",
  "phoneNumber": "08011111111",
  "idempotencyKey": "<uuid>"
}
```

### Buy Airtime
```http
POST /api/reseller/v1/airtime

{
  "network": "mtn",
  "phoneNumber": "08011111111",
  "amount": 500,
  "idempotencyKey": "<uuid>"
}
```

### Buy Cable
```http
POST /api/reseller/v1/cable

{
  "serviceID": "DSTV-COMPACT",
  "cardNumber": "1234567890",
  "idempotencyKey": "<uuid>"
}
```

### Transaction History
```http
GET /api/reseller/v1/transactions?page=1&limit=20&status=success
```

### Dashboard
```http
GET /api/reseller/v1/dashboard
```

### Update Pricing (markup)
```http
PUT /api/reseller/v1/pricing

{
  "rules": [
    { "serviceType": "data",    "flatMarkup": 20,  "percentMarkup": 0 },
    { "serviceType": "airtime", "flatMarkup": 0,   "percentMarkup": 2 },
    { "serviceType": "cable",   "flatMarkup": 100, "percentMarkup": 0 }
  ]
}
```

### Rotate API Key
```http
POST /api/reseller/auth/rotate-key
(Requires auth headers — old key stays valid 10 min after rotation)
```

---

## Transaction Statuses

| Status | Meaning |
|---|---|
| `SUCCESS` | Delivered. Wallet debited. |
| `PENDING` | Provider processing. Check back or wait for webhook. |
| `FAILED` | Failed. Wallet automatically refunded. |

---

## Error Codes

| HTTP | Meaning |
|---|---|
| 400 | Bad request / missing fields |
| 401 | Invalid API key or signature |
| 402 | Insufficient wallet balance |
| 403 | Account suspended or blocked |
| 404 | Plan not found |
| 429 | Rate limit exceeded (60 req/min) |
| 500 | Server error — retry with same idempotency key |

---

## Wallet Funding

Fund your reseller wallet via the PayStar dashboard or your assigned payment link. The webhook at `/api/reseller/v1/wallet/fund` is called automatically by the payment provider — you do not call it directly.

---

## .env additions required

```env
# Webhook secret from Payvessel dashboard (for wallet funding verification)
PAYVESSEL_WEBHOOK_SECRET=your_webhook_secret_here
```
