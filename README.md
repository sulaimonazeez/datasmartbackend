<div align="center">

# PayStar — Backend API

**Node.js · Express · MongoDB · Vercel**

A production-grade VTU (Virtual Top-Up) backend powering data, airtime, and cable subscriptions for Nigerian users — with a full white-label Reseller API for third-party integrations.

[![Node.js](https://img.shields.io/badge/Node.js-ESM-339933?logo=node.js)](https://nodejs.org)
[![Express](https://img.shields.io/badge/Express-5-black?logo=express)](https://expressjs.com)
[![MongoDB](https://img.shields.io/badge/MongoDB-Mongoose-47A248?logo=mongodb)](https://mongoosejs.com)
[![Deployed on Vercel](https://img.shields.io/badge/Deployed-Vercel-black?logo=vercel)](https://vercel.com)

</div>

---

## Table of Contents

1. [Overview](#overview)
2. [Tech Stack](#tech-stack)
3. [Project Structure](#project-structure)
4. [Environment Variables](#environment-variables)
5. [Getting Started](#getting-started)
6. [API Reference — User App](#api-reference--user-app)
   - [Authentication](#authentication)
   - [Data Plans & Purchases](#data-plans--purchases)
   - [Airtime](#airtime)
   - [Cable TV](#cable-tv)
   - [Wallet & Account](#wallet--account)
   - [Transactions](#transactions)
7. [API Reference — Reseller](#api-reference--reseller)
   - [Reseller Auth](#reseller-auth)
   - [Reseller API v1 (HMAC-signed)](#reseller-api-v1-hmac-signed)
   - [Reseller Dashboard API (JWT)](#reseller-dashboard-api-jwt)
   - [Reseller Webhook](#reseller-webhook)
8. [Authentication Deep-Dive](#authentication-deep-dive)
9. [Understanding serviceId](#understanding-serviceid)
10. [Signing Reseller Requests](#signing-reseller-requests)
11. [Error Reference](#error-reference)
12. [Security](#security)
13. [Deployment](#deployment)

---

## Overview

PayStar backend handles two distinct user types on one Express server:

| User Type | Auth Method | Purpose |
|---|---|---|
| **End User** | JWT (cookie + Bearer header) | Buy data, airtime, cable via the PayStar app |
| **Reseller** | JWT (dashboard) + HMAC-signed API key (integrations) | White-label VTU for resellers building their own apps |

Data and cable plans are sourced from **Inlomax** (upstream provider). Wallet funding is processed via **Payvessel** virtual accounts. Transactional emails are sent via **Resend**.

---

## Tech Stack

| Layer | Technology |
|---|---|
| Runtime | Node.js (ES Modules) |
| Framework | Express.js |
| Database | MongoDB via Mongoose |
| Auth | JWT (`jsonwebtoken`) + bcrypt |
| Email | Resend |
| Payments | Payvessel (virtual accounts + webhooks) |
| Scheduling | `node-cron` |
| Security | `helmet`, `express-rate-limit`, HMAC-SHA256 |
| PDF Receipts | `pdfkit` |
| Deployment | Vercel (`@vercel/node`) |

---

## Project Structure

```
├── server.js                  # Entry point — Express app, middleware, route wiring
├── vercel.json                # Vercel deployment config
├── config/
│   ├── db.js                  # MongoDB connection
│   └── providers.js           # Inlomax upstream provider config & response transforms
├── routes/
│   ├── userRouter.js          # POST /create, POST /login
│   ├── authRouter.js          # All authenticated user endpoints
│   ├── resellerRoutes.js      # All reseller endpoints (auth + v1 + dash + webhook)
│   ├── adminRoute.js          # Admin panel routes
│   ├── analyticsRoutes.js
│   ├── referralRoutes.js
│   ├── autoPurchaseRoutes.js
│   ├── notificationRoutes.js
│   └── securityRoutes.js
├── controllers/
│   ├── createController.js    # User signup
│   ├── loginController.js     # User login
│   ├── planController.js      # GET /dataplan
│   ├── buyBundleController.js # POST /data/purchase
│   ├── airtimeController.js   # POST /airtime/purchase
│   ├── cablePaymentControllers.js
│   ├── resellerAuthController.js
│   ├── resellerTransactionController.js
│   ├── resellerDashboardController.js
│   ├── resellerWebhookController.js
│   └── ...
├── middleware/
│   ├── authMiddleware.js      # verifyToken — JWT for end users
│   ├── resellerAuthMiddleware.js  # HMAC signature verification for API v1
│   ├── resellerJwtMiddleware.js   # JWT for reseller dashboard
│   ├── requirePinToken.js     # PIN verification gate
│   └── resellerRateLimiter.js
├── models/                    # All Mongoose schemas
│   ├── UserDb.js
│   ├── DataPlan.js
│   ├── CablePlan.js
│   ├── ResellerAccount.js
│   ├── ResellerApiKey.js
│   ├── ResellerTransaction.js
│   └── ...
├── services/
│   ├── transactionEngine.js   # Core debit/provider-call/finalize logic
│   ├── resellerTransactionEngine.js
│   ├── resellerKeyService.js  # Key generation, hashing, HMAC helpers
│   ├── processData.js
│   ├── processAirtime.js
│   ├── emailService.js
│   └── referralService.js
├── sdk/
│   └── paystar-sdk.js         # Drop-in JS SDK for reseller integrations
└── admin/
    ├── referralAdminController.js
    ├── securityAdminController.js
    └── analyticsAdminController.js
```

---

## Environment Variables

Create a `.env` file in the project root:

```env
# App
PORT=5000
NODE_ENV=development
CLIENT_URL=http://localhost:5173

# Database
MONGO_URI=mongodb+srv://<user>:<pass>@cluster.mongodb.net/paystar

# Auth
JWT_SECRET=your-strong-jwt-secret-here

# Payvessel (wallet funding)
PAYVSSEL_SECRETKEY=your-payvessel-webhook-secret
PAYVESSEL_ACCOUNT_KEY=your-payvessel-account-key

# Inlomax (data/cable provider)
INLOMAX_TOKEN=your-inlomax-api-token

# Resend (email)
RESEND_API_KEY=re_your_resend_key

# Cron
CRON_SECRET=your-cron-secret
```

> **Never commit `.env` to version control.** In production, set these in your Vercel dashboard under Project → Settings → Environment Variables.

---

## Getting Started

```bash
# 1. Clone and install
git clone https://github.com/your-org/paystar-backend.git
cd paystar-backend
npm install

# 2. Set up environment variables
cp .env.example .env
# Fill in your values

# 3. Start development server
node server.js
# or with nodemon
npx nodemon server.js
```

The server starts on `http://localhost:5000`.

---

## API Reference — User App

**Base URL:** `https://paystar.com.ng`

All authenticated routes require a `Bearer` token in the `Authorization` header, or the `access_token` httpOnly cookie set at login.

```
Authorization: Bearer <token>
```

---

### Authentication

#### Register
```http
POST /create
Content-Type: application/json

{
  "firstName": "Ada",
  "lastName":  "Obi",
  "email":     "ada@example.com",
  "phoneNumber": "08012345678",
  "password":  "securepassword",
  "ref":       "REFERRAL_CODE"   // optional
}
```

**Response `201`**
```json
{ "message": "User created successfully" }
```

---

#### Login
```http
POST /login
Content-Type: application/json

{
  "email":    "ada@example.com",
  "password": "securepassword"
}
```

**Response `200`**
```json
{
  "message": "Login successful",
  "token": "<jwt>",
  "user": {
    "id": "664abc...",
    "firstName": "Ada",
    "lastName": "Obi",
    "email": "ada@example.com",
    "phoneNumber": "08012345678",
    "role": "user"
  }
}
```

> Store the `token` and send it as `Authorization: Bearer <token>` on all subsequent requests.

---

#### Forgot Password
```http
POST /api/auth/forgot-password
{ "email": "ada@example.com" }
```

#### Verify OTP
```http
POST /api/auth/verify-otp
{ "email": "ada@example.com", "otp": "123456" }
```

#### Reset Password
```http
POST /api/auth/reset-password
{ "email": "ada@example.com", "otp": "123456", "newPassword": "newpass123" }
```

#### Logout
```http
POST /api/logout
```
_(requires auth)_

#### Check Auth
```http
GET /api/check
```
Returns the current logged-in user from the JWT.

---

### Data Plans & Purchases

#### Get All Data Plans
```http
GET /api/dataplan
Authorization: Bearer <token>
```

**Response `200`**
```json
{
  "status": 200,
  "message": "All data plans fetched successfully",
  "count": 42,
  "data": [
    {
      "_id": "...",
      "network": "MTN",
      "serviceID": "207",
      "dataPlan": "500MB - 30 Days",
      "amount": 97,
      "validity": "30 Days",
      "dataType": "SME"
    }
  ]
}
```

> **`serviceID` is the key field you need to buy a plan.** See [Understanding serviceId](#understanding-serviceid) below — this value is not guessable, always read it from this endpoint.

---

#### Buy Data
```http
POST /api/data/purchase
Authorization: Bearer <token>
X-Pin-Token: <pin-verification-token>
Content-Type: application/json

{
  "phoneNumber": "08012345678",
  "serviceId": "207"
}
```

> A PIN verification token is required. Call `POST /api/verify/pin` first to obtain one.

**Response `200`**
```json
{
  "message": "Data purchase successful",
  "reference": "TXN-...",
  "status": "SUCCESS"
}
```

---

### Airtime

#### Buy Airtime
```http
POST /api/airtime/purchase
Authorization: Bearer <token>
X-Pin-Token: <pin-verification-token>
Content-Type: application/json

{
  "network":     "mtn",
  "phoneNumber": "08012345678",
  "amount":      500
}
```

Networks: `mtn` | `airtel` | `glo` | `9mobile`  
Amount range: ₦1 – ₦10,000

---

### Cable TV

#### Get Cable Plans
```http
GET /api/cable/plans
Authorization: Bearer <token>
```

#### Verify Smart Card / IUC Number
```http
POST /api/verify/cable
Authorization: Bearer <token>
Content-Type: application/json

{
  "provider":   "DSTV",
  "cardNumber": "1234567890"
}
```

Returns the subscriber name for confirmation before payment.

#### Subscribe to Cable
```http
POST /api/cable/subscribe
Authorization: Bearer <token>
X-Pin-Token: <pin-verification-token>
Content-Type: application/json

{
  "serviceID":  "312",
  "cardNumber": "1234567890"
}
```

---

### Wallet & Account

#### Get Balance
```http
GET /api/balance
Authorization: Bearer <token>
```

#### Generate Virtual Account
```http
POST /api/account/generate
Authorization: Bearer <token>
```

#### Get Account Details
```http
GET /api/fetch/details
Authorization: Bearer <token>
```

---

### Transactions

#### Get Transaction History
```http
GET /api/transaction
Authorization: Bearer <token>
```

#### Download Receipt (PDF)
```http
GET /api/transaction/:id/receipt
Authorization: Bearer <token>
```

Returns a PDF file stream.

---

### PIN Management

#### Set PIN
```http
POST /api/pin/set-up
Authorization: Bearer <token>
{ "pin": "1234" }
```

#### Check PIN Status
```http
GET /api/pin/status
Authorization: Bearer <token>
```

#### Verify PIN (Get Pin Token)
```http
POST /api/verify/pin
Authorization: Bearer <token>
{ "pin": "1234" }
```

Returns a short-lived `pinToken`. Send this as `X-Pin-Token` header on purchase routes.

#### Update PIN
```http
POST /api/update-pin
Authorization: Bearer <token>
{ "currentPin": "1234", "newPin": "5678" }
```

---

## API Reference — Reseller

PayStar has a complete white-label reseller system. Resellers register, get approved, fund their wallet, and use the API to sell data/airtime/cable from their own apps.

**Reseller Base URL:** `https://paystar.com.ng/api/reseller`

---

### Reseller Auth

These endpoints use email + password. No API key needed here.

#### Register
```http
POST /api/reseller/auth/register
Content-Type: application/json

{
  "businessName": "MyVTU Ltd",
  "ownerName":    "John Doe",
  "email":        "john@myvtu.com",
  "phone":        "08012345678",
  "password":     "strongpassword"
}
```

**Response `201`**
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

> Your account starts as `pending`. API calls to `/v1/*` return `403` until a PayStar admin approves you.

---

#### Login
```http
POST /api/reseller/auth/login
{ "email": "john@myvtu.com", "password": "strongpassword" }
```

#### Forgot / Reset Password
```http
POST /api/reseller/auth/forgot-password
POST /api/reseller/auth/reset-password
```

#### Get Profile & Keys
```http
GET /api/reseller/auth/me      # requires JWT
GET /api/reseller/auth/keys    # shows key prefix only (secret not stored in plain text)
```

#### Rotate API Key
```http
POST /api/reseller/auth/rotate-key
Authorization: Bearer <reseller-jwt>
```

The old key remains valid for **10 minutes** after rotation — giving you time to deploy the new one without downtime. The new `apiSecret` is shown **once** in the response.

---

### Reseller API v1 (HMAC-signed)

These are the endpoints for your own app or server. Every request must include three headers — see [Signing Reseller Requests](#signing-reseller-requests).

**Base:** `https://paystar.com.ng/api/reseller/v1`

---

#### Get Balance
```http
GET /v1/balance
```
```json
{
  "success": true,
  "data": { "balance": 15230.50, "totalProfit": 4210, "currency": "NGN" }
}
```

---

#### Get Plans
```http
GET /v1/plans?type=data&network=MTN
GET /v1/plans?type=data               # all networks
GET /v1/plans?type=cable
```

**Response `200`** — Data example:
```json
{
  "success": true,
  "count": 1,
  "data": [
    {
      "serviceID":     "207",
      "network":       "MTN",
      "dataPlan":      "500MB - 30 Days",
      "validity":      "30 Days",
      "baseCost":      97,
      "resellerPrice": 117,
      "currency":      "NGN"
    }
  ]
}
```

**Response `200`** — Cable example:
```json
{
  "success": true,
  "count": 1,
  "data": [
    {
      "serviceID":     "312",
      "provider":      "DSTV",
      "planName":      "DStv Compact",
      "baseCost":      9000,
      "resellerPrice": 9100,
      "currency":      "NGN"
    }
  ]
}
```

> `serviceID` is an opaque code from the upstream provider — not a human-readable slug. Always read it from this endpoint; never hardcode it.

---

#### Buy Data
```http
POST /v1/data
Content-Type: application/json

{
  "serviceId":      "207",
  "phoneNumber":    "08012345678",
  "idempotencyKey": "f47ac10b-58cc-4372-a567-0e02b2c3d479"
}
```

**Response `200`**
```json
{
  "success": true,
  "status": "SUCCESS",
  "message": "Completed",
  "reference": "RS-DATA-...",
  "providerReference": "..."
}
```

---

#### Buy Airtime
```http
POST /v1/airtime

{
  "network":        "mtn",
  "phoneNumber":    "08012345678",
  "amount":         500,
  "idempotencyKey": "<uuid>"
}
```

Networks: `mtn` | `airtel` | `glo` | `9mobile` — Minimum ₦50.

---

#### Buy Cable
```http
POST /v1/cable

{
  "serviceID":      "312",
  "cardNumber":     "1234567890",
  "idempotencyKey": "<uuid>"
}
```

---

#### Transaction History
```http
GET /v1/transactions?page=1&limit=20&status=success&serviceType=data
```

Query params: `page`, `limit` (max 100), `status` (`success`|`pending`|`failed`), `serviceType` (`data`|`airtime`|`cable`)

---

#### Dashboard Summary
```http
GET /v1/dashboard
```

Returns wallet balance, last-30-day volume/profit, status breakdown, and 10 most recent transactions.

---

#### Set Pricing (Markup)
```http
PUT /v1/pricing

{
  "rules": [
    { "serviceType": "data",    "flatMarkup": 20, "percentMarkup": 0 },
    { "serviceType": "airtime", "flatMarkup": 0,  "percentMarkup": 2 },
    { "serviceType": "cable",   "flatMarkup": 100,"percentMarkup": 0 }
  ]
}
```

`flatMarkup` is in Naira. `percentMarkup` is 0–100% of the base cost. Both can be combined.  
Formula: `amountCharged = baseCost + flatMarkup + (percentMarkup / 100) × baseCost`

---

### Reseller Dashboard API (JWT)

The React reseller dashboard uses these. Same endpoints as v1, just under `/dash` and authenticated with a JWT (`Authorization: Bearer <token>`) instead of HMAC.

```
GET  /api/reseller/dash/balance
GET  /api/reseller/dash/plans
GET  /api/reseller/dash/transactions
GET  /api/reseller/dash/dashboard
POST /api/reseller/dash/data
POST /api/reseller/dash/airtime
POST /api/reseller/dash/cable
PUT  /api/reseller/dash/pricing
```

---

### Reseller Webhook

PayStar receives this from Payvessel when a reseller funds their wallet via bank transfer. **Do not call this yourself.**

```http
POST /api/reseller/webhook/fund
```

Secured by HMAC-SHA512 signature + IP whitelist (`3.255.23.38`, `162.246.254.36`). Idempotent — duplicate references are silently ignored.

---

## Authentication Deep-Dive

### End-User Auth

1. `POST /login` → returns `token` (JWT, 7-day expiry) in both response body and `access_token` httpOnly cookie.
2. Send on every request as `Authorization: Bearer <token>` **or** let the cookie be sent automatically.
3. The token contains: `id`, `email`, `firstName`, `lastName`, `phoneNumber`, `role`.

### Reseller Dashboard Auth

Same flow — `POST /api/reseller/auth/login` returns a `token` stored in the `reseller_token` httpOnly cookie and localStorage. Use `Authorization: Bearer <token>` on `/dash/*` routes.

### Reseller API Key Auth (v1)

For programmatic integrations. See [Signing Reseller Requests](#signing-reseller-requests).

---

## Understanding serviceId

`serviceId` (also `serviceID`) is the single most important concept to get right.

**What it is:** An opaque numeric code assigned by our upstream provider (Inlomax) to each data or cable plan. It's things like `"207"`, `"312"` — not `"MTN-500MB"` or anything you can guess.

**Why it exists:** When you call `POST /v1/data`, PayStar needs to know exactly which plan to purchase from Inlomax. The `serviceId` is how you tell it.

**The right workflow:**

```
1. Call GET /api/dataplan              → get list of plans with serviceID
2. Show plans to your user
3. User picks a plan
4. Use that plan's serviceID in POST /api/data/purchase
```

**Never hardcode a `serviceId`.** Plans sync periodically from the upstream provider and their IDs can change. A `404 Plan not found` response means you should refetch `/api/dataplan` and try again with the fresh `serviceID`.

**Quick example:**
```js
// Step 1: Get plans
const res = await fetch("/api/dataplan", { headers: { Authorization: `Bearer ${token}` } });
const { data: plans } = await res.json();

// Step 2: Find the plan you want
const mtn500mb = plans.find(p => p.network === "MTN" && p.dataPlan.includes("500MB"));

// Step 3: Buy using its serviceID — the exact value from Step 1
await fetch("/api/data/purchase", {
  method: "POST",
  headers: { Authorization: `Bearer ${token}`, "X-Pin-Token": pinToken },
  body: JSON.stringify({ phoneNumber: "08012345678", serviceId: mtn500mb.serviceID })
});
```

---

## Signing Reseller Requests

Every request to `/api/reseller/v1/*` must include three headers:

| Header | Value |
|---|---|
| `x-api-key` | Your `apiKey` |
| `x-timestamp` | Current Unix time in **seconds** (not ms) |
| `x-paystar-signature` | HMAC-SHA256 signature (see below) |

**How to generate the signature:**

```js
const crypto = require("crypto");

function signRequest(apiKey, apiSecret, timestamp, body) {
  // 1. Hash the request body
  const bodyHash = crypto.createHash("sha256")
    .update(JSON.stringify(body))
    .digest("hex");

  // 2. Build the string to sign
  const payload = `${apiKey}:${timestamp}:${bodyHash}`;

  // 3. The signing key is sha256(apiSecret) — NOT the raw secret
  const signingKey = crypto.createHash("sha256")
    .update(apiSecret)
    .digest("hex");

  // 4. HMAC-SHA256 the payload with the derived signing key
  return crypto.createHmac("sha256", signingKey)
    .update(payload)
    .digest("hex");
}
```

> **Step 3 is the #1 integration mistake.** You sign with `sha256(apiSecret)` as the HMAC key — not the raw secret itself. This is intentional: PayStar stores only a hash of your secret.

Requests with a timestamp more than **5 minutes** from the server clock are rejected (replay protection).

### Using the SDK Instead

Skip all signing complexity with the official SDK (`sdk/paystar-sdk.js`):

```js
import { createPaystarClient } from "./paystar-sdk.js";

const paystar = createPaystarClient({
  apiKey:    process.env.PAYSTAR_API_KEY,
  apiSecret: process.env.PAYSTAR_API_SECRET,
});

// Signing, timestamps and idempotency keys are all handled for you
const balance = await paystar.getBalance();
const result  = await paystar.buyDataByNetwork("MTN", "08012345678", "500MB - 30 Days");
```

---

## Error Reference

All error responses follow this envelope:

```json
{
  "success": false,
  "message": "Human-readable description",
  "error": { "code": "MACHINE_READABLE_CODE" },
  "data": null
}
```

| HTTP | Code | Meaning | Action |
|---|---|---|---|
| 400 | `BAD_REQUEST` | Missing or invalid fields | Fix the request body |
| 401 | `INVALID_SIGNATURE` | Bad API key or wrong signature | Re-check signing implementation (§ above) |
| 402 | `INSUFFICIENT_BALANCE` | Wallet too low | Fund the wallet |
| 403 | `ACCOUNT_SUSPENDED` | Account pending/suspended/blocked | Contact support |
| 404 | `NOT_FOUND` | Plan or resource not found | Refetch `/plans` and retry with fresh `serviceId` |
| 409 | `DUPLICATE_REQUEST` | Same `idempotencyKey` already used | The `data` field holds the original result — no double charge |
| 429 | `RATE_LIMITED` | Over 60 req/min | Back off; `retryAfter` is in the response |
| 500 | `SERVER_ERROR` | Server-side failure | Safe to retry with the **same** `idempotencyKey` |

### Transaction Statuses

| Status | Meaning | Wallet |
|---|---|---|
| `SUCCESS` | Delivered | Debited, profit credited |
| `PENDING` | Provider still processing | Debited — resolves via webhook or polling |
| `FAILED` | Did not go through | Auto-refunded |

---

## Security

- **Helmet** — HTTP security headers on all responses
- **CORS** — Allowlist: `paystar.com.ng`, `localhost:5173`, `*.vercel.app`
- **JWT** — 7-day expiry; sent as httpOnly cookie + response body for cross-domain support
- **PIN token** — Short-lived token required for all money-moving routes; prevents replay attacks
- **Brute-force protection** — Failed login attempts are tracked and flagged
- **Reseller HMAC** — 5-minute replay window; signing key is `sha256(secret)` so raw secret is never stored
- **Webhook IP whitelist** — Payvessel webhook only accepted from `3.255.23.38`, `162.246.254.36`
- **Idempotency** — All purchase endpoints are idempotent; duplicate `idempotencyKey` returns the original result, never charges twice
- **Rate limiting** — 60 req/min per reseller on all `/v1/*` endpoints; stricter limits on auth endpoints

---

## Deployment

The backend deploys to **Vercel** with zero config.

```json
// vercel.json (already included)
{
  "version": 2,
  "builds": [{ "src": "server.js", "use": "@vercel/node", "config": { "maxDuration": 60 } }],
  "routes": [{ "src": "/(.*)", "dest": "server.js" }]
}
```

```bash
# Deploy
npx vercel --prod
```

Set all environment variables in Vercel dashboard → Project → Settings → Environment Variables before deploying.

> `trust proxy` is set in `server.js` so `req.ip` and all IP-based rate limiters resolve the real client IP, not Vercel's internal proxy.