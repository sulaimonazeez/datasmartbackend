# PayStar Reseller System — Audit, Redesign & Migration Plan

Scope: `ResellerAccount`, `ResellerApiKey`, `ResellerTransaction`, `ResellerWalletFunding`, `ResellerAuditLog`, all `reseller*` controllers/middleware/routes, `resellerKeyService.js`, `payvesselResellerAccount.js`.

**Headline finding: your reseller system is in much better shape than the brief suggested.** It already has bcrypt password hashing, hashed API keys, HMAC request signing, timing-safe comparisons, idempotency keys, Mongo transactions around debits, per-reseller rate limiting, key rotation with a grace period, and audit logging with TTL. That's a real foundation — most VTU resold platforms in this space don't have any of that. The redesign below is about closing the specific gaps that remain, not throwing this away.

---

## STEP 1 — System Audit

### What it does today
Two parallel auth systems share one `ResellerAccount`/`ResellerTransaction` data layer:
- **Dashboard auth** (`/reseller/auth/*` + `/reseller/dash/*`): email+password → JWT in an httpOnly cookie. Used by your own React dashboard.
- **Public API** (`/reseller/v1/*`): API key + HMAC-SHA256 signature over `apiKey:timestamp:bodyHash`, using `hash(secret)` as the HMAC key so the raw secret is never stored. Used by third-party developers.

Both paths converge on the same controllers (`getBalance`, `buyData`, `buyAirtime`, `buyCable`, `getTransactions`, `getDashboard`, `updatePricing`) via `req.reseller` — good design, no duplicated business logic.

Wallet funding has its own webhook (`resellerWebhookController.js`) tied to a Payvessel virtual account per reseller, with a separate `ResellerWalletFunding` ledger for idempotency. Admin oversight (`adminResellerController.js`) covers approval, status changes, transaction/audit-log viewing, and manual wallet adjustment.

### What's well implemented
- Passwords: bcrypt, cost 12, with a dummy-hash timing-safe-enumeration guard on login.
- API keys/secrets: never stored in plaintext, only SHA-256 hashes; shown once.
- HMAC signing with a 5-minute replay window and `crypto.timingSafeEqual`.
- Account lockout after 5 failed logins (30 min).
- Idempotency keys are a real unique-indexed field on `ResellerTransaction`, not just convention.
- Multi-tenant data isolation: every transaction/audit query is scoped by `reseller: ObjectId`, and the compound index `{reseller, createdAt}` supports it at scale.
- Key rotation has a 10-minute grace window so a reseller's running integration doesn't break mid-rotation.
- Reconciliation pattern exists elsewhere in your codebase (`reconcileStuckPurchases.js`) — you clearly know this class of problem. It just isn't applied to resellers (see below).

### What's broken or unsafe

**1. A second, dangerous wallet-funding webhook exists, unused but live in the codebase.**
`resellerDashboardController.js` exports `walletFundWebhook`. It is not wired into any route today — but it:
- Trusts a client-supplied `resellerId` and `amount` directly from the request body and does `$inc` with no idempotency check (the comment literally says *"In production, track processed webhook references in a separate collection"* — and then doesn't).
- Skips signature verification entirely whenever `PAYVESSEL_WEBHOOK_SECRET` is unset ("dev mode"), which **fails open**, not closed.
- If anyone ever copy-pastes a route line wiring this up (easy mistake — it sits right next to the real `updatePricing`/`getDashboard` exports), it becomes an unauthenticated wallet-credit endpoint. **Delete this function.** It's a live landmine, not dead code.

**2. Idempotency has a TOCTOU gap that surfaces as a 500, not graceful dedup.**
`checkIdempotency()` does a `findOne` before `create()`. If two requests with the same `idempotencyKey` arrive close together (a classic retry-on-timeout pattern from any HTTP client), both can pass the `findOne` check before either commits. The second `create()` then throws a Mongo `E11000` duplicate-key error, which falls through to the generic `catch` block → `500 Server error`. The client retried *specifically because* the first request seemed to fail, gets a 500 again, and may retry a third time. The unique index is doing its job preventing a double-charge, but the API contract breaks: a reseller doing the right thing (idempotent retries) sees errors instead of "duplicate request, here's your original result."

**3. The provider call happens *inside* the open MongoDB transaction.**
In `buyData`/`buyAirtime`/`buyCable`, the sequence is: open session → debit wallet → call the external provider (`purchaseData`, `purchaseAirtime`, or a raw `axios.post` to Inlomax with **no timeout set**) → update transaction status → commit. This means:
- A slow provider holds a write lock on the reseller's `ResellerAccount` document for the duration of the HTTP call, serializing that reseller's own concurrent requests and increasing the odds of `WriteConflict` errors under load — which the code does not catch or retry.
- Your own `vercel.json` caps function duration at 60s, and MongoDB's default transaction lifetime limit is also ~60s. A slow Inlomax response can hit either ceiling.
- If the process is killed mid-call (Vercel cold-stop, redeploy, OOM) **after** the provider has actually delivered data/airtime to the customer but **before** `commitTransaction()` runs, the whole transaction — debit and transaction record — rolls back. The customer got their data; the reseller was never charged. That's a revenue leak, the inverse of the more common "customer charged, nothing delivered" failure mode.
- This is the opposite design choice from `transactionEngine.js`/`reconcileStuckPurchases.js` elsewhere in your codebase, which deliberately calls the provider *outside* the transaction for exactly this reason. The reseller path doesn't follow that lesson.

**4. No reconciliation job for stuck reseller transactions.**
`reconcileStuckPurchases.js` only queries the `Purchase` model (regular end-user purchases). `ResellerTransaction` records that get stuck in `"processing"` — which *can* happen even with the current design if a provider call hangs past whatever it takes for the process to be killed — have no automatic recovery. A reseller's money can be debited and simply sit unresolved.

**5. Admin wallet adjustment has a race condition and no durable audit trail.**
`adjustResellerWallet` reads `reseller.walletBalance`, computes a delta in application code, then calls `.save()` — not an atomic `$inc`. Two concurrent admin adjustments (or one admin adjustment racing a reseller's own purchase debit, since they don't share a session) can lose an update. Separately, the only record of *who* adjusted *what* and *why* is `console.log` — which on Vercel is ephemeral and not queryable. This should be a `$inc`-based atomic update plus a permanent ledger entry (you already have the pattern: `ResellerAuditLog` or a new `ResellerWalletFunding`-style ledger), not a log line.

**6. Wallet-funding webhook credits the wallet before persisting the idempotency record.**
In `resellerWebhookController.js`, the order is: atomic `$inc` to credit the wallet, *then* `ResellerWalletFunding.create()`. If the process dies between those two lines (and Payvessel retries the webhook, which it will if it doesn't get a fast 200 — though you do ack immediately, so the more realistic trigger is your own process crashing right after the `$inc`), the funding record is never written, the idempotency check on the next legitimate retry won't find it, and the wallet gets credited twice. Flipping the order (create the funding record first, using its unique index as the actual idempotency gate, then credit the wallet) makes this safe — write the ledger entry, and only credit if that write succeeds.

**7. Reseller identity in the wallet webhook is matched by email, not by virtual account number.**
You already store `virtualAccount.accountNumber` per reseller specifically because Payvessel virtual accounts are 1:1 with resellers. But the webhook looks up the reseller by `payload.customer.email` instead. If Payvessel ever sends a slightly different email casing/format than what's stored, or a reseller's registered email changes, a real bank transfer arrives and silently fails to credit anyone — logged as a warning, money effectively lost from the reseller's perspective until someone notices. Match on account number first, falling back to email only if needed.

### What's inconsistent or duplicated
- `resellerAuthRateLimiter` is exported from `resellerRateLimiter.js` but never imported anywhere — `resellerRoutes.js` defines its own separate, slightly different inline `authLimiter` instead (20/15min vs the unused one's 10/15min). Pick one.
- Cable purchase logic calls Inlomax directly with a raw `axios.post` inside the controller, while data/airtime go through a `services/process*.js` abstraction. This means cable has no shared retry/timeout/error-shape handling with the other two service types, and is the one place a `timeout` is missing.
- `verifyHash()` in `resellerKeyService.js` is fully implemented but never called anywhere — the auth middleware re-derives the comparison inline. Either use it or remove it; right now it's a second, slightly different code path someone could mistakenly reach for during a future edit.

### What's unclear or overcomplicated
- The HMAC scheme — sign with `sha256(secret)` instead of the raw `secret` — is a legitimate way to avoid storing the raw secret while still verifying signatures, but it's a non-standard convention every integrating developer needs to get exactly right (most Stripe-style examples online sign with the raw secret, so anyone copying boilerplate will silently produce a wrong signature). It needs to be the most prominent thing in your docs and a working code sample in 2–3 languages, or it will generate a disproportionate amount of support tickets. Worth keeping for the security property, but document loudly.
- `ResellerAccount.computePrice()` rounds to 2dp using `Math.round(x * 100) / 100`, which is fine for display but means a markup of e.g. 1.5% on ₦97 produces fractional-kobo pricing decisions baked into `amountCharged` — verify this matches how your ledger/profit reporting expects amounts to be represented (kobo as integers is generally safer than floats for money; worth a follow-up even though it's outside strict reseller scope).

**8. `serviceId`/`serviceID` exposes a volatile, provider-owned opaque code directly to third-party integrators.**
`DataPlan.serviceID` and `CablePlan.serviceID` are populated verbatim from Inlomax's own catalog (`config/providers.js: serviceID: item.serviceID`), and the resync job (`fetchAndStoreInlomax`) does `deleteMany({})` then re-inserts the full catalog on every run. There is no PayStar-owned stable identifier for a plan — only whatever code Inlomax currently assigns. Two consequences:
- **For integrators:** there is no human-readable or predictable `serviceId` format to document (it's not `"MTN-1GB"` or any slug) — the only correct usage pattern is "call `GET /plans`, use the `serviceID` field verbatim, every time." This needs to be the most prominent rule in the docs, not a buried detail.
- **For correctness:** if Inlomax ever reassigns a `serviceID` to a different plan between resyncs, a reseller holding a cached value from before the resync could purchase the wrong plan, or get an unexpected "plan not found." Worth adding a PayStar-owned `planCode` (stable, generated once per logical plan — e.g. `network + normalized plan name` — and preserved across resyncs by matching on that key instead of wiping the whole collection) so resellers integrate against an identifier *you* control and guarantee stability for, with the volatile provider `serviceID` kept as an internal-only field.

- Unused-but-live unauthenticated wallet-credit webhook (critical).
- Fail-open signature verification when secret env var is missing, in both webhook handlers.
- TOCTOU on idempotency writes (medium — data integrity is protected by the unique index, but the error path needs handling).
- TOCTOU on admin wallet adjustment (medium).
- No explicit `timeout` on the Inlomax cable request (resource exhaustion / hung connections under provider degradation).
- Reseller lookup-by-email in webhook (silent money loss, not a breach, but a real operational risk).

### What could break at scale (10k+ resellers / high transaction volume)
- **Document-level lock contention.** Every purchase does a transactional read-modify-write on the single `ResellerAccount` document for balance + (on success) `totalProfit`. A reseller running concurrent requests (e.g., a backend processing a queue of customer top-ups) will see `WriteConflict`-driven failures with no retry logic, because all of those writes serialize on one document held open across an external HTTP call. Splitting "debit and check sufficiency" into a single atomic `findOneAndUpdate` with a `walletBalance: { $gte: amountCharged }` filter (no multi-document transaction needed for that step) removes both the lock-hold-during-HTTP-call problem and the need for transactions entirely in the common case.
- **`ResellerAuditLog` write volume.** Every single API call writes an audit document (fire-and-forget, fine for latency) — at 10k active resellers doing even modest API traffic, this is a non-trivial steady write load on top of the TTL-index housekeeping. Not urgent, but worth capacity-planning, and consider sampling/excluding high-frequency read endpoints (`GET /balance`, `GET /plans`) from full-body audit logging while keeping all mutating endpoints fully logged.
- **`getPlans` has no caching.** Every reseller, every call, re-runs a full collection scan-ish query and recomputes pricing in application code. Plans change rarely; this is a clear cache candidate (even a 30–60s in-memory or Redis-less TTL cache would cut DB load substantially at scale).
- **Rate limiting is in-memory (`express-rate-limit` default store).** On Vercel serverless, each function instance has its own memory — the "60 requests/min per reseller" limit is actually closer to "60 × (number of warm instances)" in practice. At meaningful concurrency this undercounts real traffic and won't actually stop abusive callers. This needs a shared store (Redis/Upstash) to mean anything once you have real scale or a public API surface.

---

## STEP 2 — Security Review & Fixes

| # | Issue | Fix |
|---|---|---|
| 1 | Unused unauthenticated wallet-credit webhook in `resellerDashboardController.js` | **Delete `walletFundWebhook` entirely.** Only `resellerWebhookController.js`'s version should exist. |
| 2 | Signature check "skips" (passes) when `PAYVESSEL_WEBHOOK_SECRET`/equivalent is unset | In `verifyPayvesselSignature()`, **fail closed**: if `NODE_ENV === "production"` and no secret is configured, reject with 500/401 and alert — never silently accept. |
| 3 | Idempotent retry on race throws 500 instead of returning original result | Wrap `ResellerTransaction.create()` in try/catch for `err.code === 11000`; on that specific error, re-query by `{reseller, idempotencyKey}` and return the existing record with `idempotent: true`, same as the happy-path duplicate check. |
| 4 | Provider call inside open Mongo transaction | Restructure (Step 3) so the debit is a single atomic `findOneAndUpdate`, the provider call happens with no transaction open, and the final status update is a second atomic write keyed by transaction `_id` + idempotency key. |
| 5 | No reconciliation for stuck `ResellerTransaction` records | Extend (or parameterize) `reconcileStuckPurchases.js` to also sweep `ResellerTransaction` where `status: "processing"` past a timeout, refunding to `walletBalance` the same way it refunds `Balance`. |
| 6 | Admin wallet adjustment: read-then-save race, no durable audit | Use `findOneAndUpdate` with `$inc` and (for debits) a `walletBalance: { $gte: value }` filter so insufficient balance fails atomically instead of via a separate read. Write a `ResellerAuditLog`/ledger entry recording admin id, delta, reason, before/after balance — not just `console.log`. |
| 7 | Wallet webhook credits balance before the idempotency ledger row exists | Reorder: create the `ResellerWalletFunding` row first (its unique index on `transactionReference` is the real idempotency gate — let `E11000` mean "already processed, skip"), only `$inc` the wallet after that write succeeds. |
| 8 | Webhook resolves reseller by email only | Look up by `virtualAccount.accountNumber` from the payload first (you already collect this at account-number granularity from Payvessel); fall back to email only if no account-number field is present in the payload, and alert/log loudly on fallback so you notice drift. |
| 9 | No `timeout` on the Inlomax cable request | Add `timeout: 15_000` (matching the pattern already used in `payvesselResellerAccount.js`) and move the call into a `services/processCable.js`-style wrapper to match data/airtime. |
| 10 | Dead `verifyHash()` and a second, unused, slightly different rate limiter | Remove `verifyHash` (or have the auth middleware call it instead of inlining the comparison) and remove the unused `resellerAuthRateLimiter`, keeping only the one actually wired into `resellerRoutes.js`. |
| 11 | In-memory rate limiting under serverless | Move to a shared store (`rate-limit-redis` + Upstash/Redis, since you're already on Vercel) before this is relied on for real abuse prevention. |
| 12 | HMAC scheme signs `sha256(secret)` rather than raw `secret` | Not a vulnerability — a legitimate way to avoid storing the raw secret. Keep it, but it must be the loudest, most example-heavy part of the public docs (Step 6), since it diverges from the convention every other "Stripe-style" API uses. |

None of these require changing the *external* API contract except #3 (now returns 200 + `idempotent: true` instead of 500 on the race case — strictly an improvement) and #4 internally (response shape to the reseller is unchanged; only the implementation moves the provider call outside the lock).

---

## STEP 3 — Architecture Redesign

### Principles
1. Keep the dual-auth-path-into-shared-controllers structure — it already works and avoids duplication.
2. Never hold a multi-document transaction open across an external HTTP call.
3. Every money-moving write is either a single atomic `findOneAndUpdate` with a sufficiency filter, or — when multiple documents truly must move together (e.g. crediting `totalProfit` *and* finalizing transaction status) — a short transaction containing **only fast, local Mongo operations**, opened *after* the provider responds.
4. Idempotency is enforced by the database (unique index), and the application layer treats the resulting duplicate-key error as the success path, not an exception.

### Reseller model structure (unchanged at the schema level — it's already clean)
`ResellerAccount` / `ResellerApiKey` / `ResellerTransaction` / `ResellerWalletFunding` / `ResellerAuditLog` stay as-is. Two additions:
- `ResellerTransaction.lockVersion` (or rely on `updatedAt` + status as the optimistic-concurrency check) isn't needed once the debit becomes a single atomic operation — no schema change required there.
- A `ResellerWalletAdjustment` collection (or repurpose `ResellerWalletFunding` with a `source: "admin" | "payvessel"` field) so manual admin adjustments get the same permanent, queryable ledger that automated funding gets.

### Authentication strategy — keep both, tightened
- **Dashboard (humans):** email + password → JWT cookie. No change beyond what's in Step 2.
- **Public API (machines):** API key + HMAC, signed with `sha256(secret)`. No change to the mechanism — it's sound — but see Step 6 for how critically this needs documenting.
- Both converge on `req.reseller` so controllers stay auth-agnostic. This is correct; preserve it.

### New transaction flow (replaces the in-transaction provider call)

```
1. Validate input.
2. Atomic idempotency+debit in one step:
     ResellerAccount.findOneAndUpdate(
       { _id: resellerId, walletBalance: { $gte: amountCharged } },
       { $inc: { walletBalance: -amountCharged } }
     )
   → null result = insufficient balance, return 402. No transaction needed.
3. Create the ResellerTransaction row with status "processing" and the
   idempotencyKey (unique index is the dedup gate — catch E11000 here,
   look up and return the existing row as `idempotent: true`).
   If step 3 fails AFTER step 2 succeeded, immediately reverse step 2's
   debit ($inc the same amount back) before returning the error — this
   is the one place a tiny compensating action replaces a transaction.
4. Call the provider — no DB lock held, no transaction open.
5. Atomic finalize, keyed by transaction _id:
     - success: $set status, providerRef, providerResponse;
                $inc totalProfit on ResellerAccount
     - failed:  $set status, refundApplied: true;
                $inc walletBalance back on ResellerAccount
     - pending: $set status only — leave for reconciliation/webhook to finalize
6. Audit log write (fire-and-forget, unchanged).
```

This removes the multi-document transaction entirely from the hot path. The only "transaction-shaped" risk left is steps 2→3, covered by the explicit compensating reversal in step 3's failure branch — and that window is two fast local writes with nothing external in between, so it's milliseconds, not the duration of a provider call.

### Reconciliation
Generalize `reconcileStuckPurchases.js` into a shared `reconcileStuckByModel(Model, balanceField, ownerField)` helper, or duplicate the pattern into `reconcileStuckResellerTransactions.js`, scheduled on the same cron. Same claim-then-refund approach: atomically flip `processing → reconciling`, refund `walletBalance` via `$inc`, mark `failed` + `refundApplied: true`.

### Pricing override logic
Unchanged — `computePrice()` per service type with flat + percent markup is clear and correct. Only note from Step 1 (kobo-as-integer vs float) applies if you want to harden against floating-point drift at very high volume; not urgent.

### Versioning strategy
You already have `/reseller/v1/*`. When a breaking change is needed, add `/reseller/v2/*` as a new router mounted alongside v1 (not replacing it), with a documented sunset date for v1 communicated to integrators via the dashboard and email — never break v1 silently.

### Suggested folder structure (mostly what you have, with the cable service extracted and a reconciliation file added)
```
controllers/
  resellerAuthController.js
  resellerTransactionController.js      (now calls services/processCable.js too)
  resellerDashboardController.js        (walletFundWebhook REMOVED)
  resellerWebhookController.js
  adminResellerController.js
services/
  resellerKeyService.js
  payvesselResellerAccount.js
  processData.js / processAirtime.js / processCable.js   (cable added, matches the others)
middleware/
  resellerJwtMiddleware.js
  resellerAuthMiddleware.js
  resellerRateLimiter.js                (single authLimiter export, used consistently)
cron/
  reconcileStuckPurchases.js
  reconcileStuckResellerTransactions.js  (new)
models/  — unchanged, + optional ResellerWalletAdjustment
```

---

## STEP 4 — Reseller Business Logic Fixes (recap, tied to Step 3)
- **Pricing:** unchanged, already correct (`getMarkup` → `computePrice`).
- **Wallet debit/credit:** moves to atomic `$inc` with a sufficiency filter (Step 3) — eliminates the negative-balance class of bug structurally, not just by convention.
- **Transaction recording:** unchanged shape, but now finalized by a single keyed atomic update instead of inside a long-lived transaction.
- **Admin overrides:** wallet adjustments become atomic + permanently ledgered (Step 2 #6).
- **Failure handling:** refunds are now a `$inc` reversal triggered by the provider result, not a transaction rollback — this also fixes the Step 1 "customer got data, reseller never charged" leak, because the debit is already committed *before* the provider is called and only reversed on explicit failure, never silently discarded by a crash.
- **No double charging:** guaranteed by the unique index on `idempotencyKey`, now paired with correct handling of the race (Step 2 #3) instead of surfacing as a 500.
- **No negative balance:** guaranteed by the `$gte` filter on the atomic debit — there's no window where a balance check and the debit are separate operations.
- **No race conditions:** the only remaining multi-step sequence (debit → create transaction row) has an explicit, fast, local compensating action if the second step fails; everything else is single-document atomic writes.

---

## STEP 5 — Public API Design (v1)

Your existing `/reseller/v1/*` surface already matches this well. Formalizing it:

- **Base URL:** `https://paystar.com.ng/api/reseller/v1`
- **Auth:** `x-api-key`, `x-timestamp` (Unix seconds), `x-paystar-signature` (HMAC-SHA256 of `apiKey:timestamp:sha256(body)`, keyed by `sha256(secret)` — see Step 6 for why this isn't the usual convention).
- **Idempotency:** `idempotencyKey` (UUID v4) in the body of every mutating `POST`. Required, not optional — the API should 400 if it's missing on `/data`, `/airtime`, `/cable`.
- **Rate limiting:** 60 req/min per reseller (move to shared Redis store per Step 2 #11 before relying on this at scale).
- **Response envelope** (already what you produce, formalize as the standard):
```json
{ "success": true | false, "message": "", "data": {}, "meta": {} }
```
- **Endpoints:** `GET /balance`, `GET /plans`, `POST /data`, `POST /airtime`, `POST /cable`, `GET /transactions`, `GET /dashboard`, `PUT /pricing` — all present today.
- **Webhooks (recommended addition, not yet built):** a `webhookUrl` field on `ResellerAccount`, and a fire on every transaction's terminal state change (`success`/`failed`), signed the same way your own Payvessel webhook is verified (HMAC over the raw body, timestamp header, replay window) — so resellers building on top of you get the same async-resolution pattern you rely on. This matters most for `pending` → `success`/`failed` transitions that happen after the initial response.
- **Error format:** keep the existing envelope; standardize an `error.code` machine-readable field (`INSUFFICIENT_BALANCE`, `INVALID_SIGNATURE`, `RATE_LIMITED`, `DUPLICATE_REQUEST`, `PLAN_NOT_FOUND`) alongside the human `message`, so SDKs can branch on code rather than string-matching messages.

---

## STEP 7 — Testing & Edge Cases

| Case | Current behavior | After fixes |
|---|---|---|
| Duplicate request (same idempotencyKey, sequential) | ✅ Returns cached result | Unchanged |
| Duplicate request (same idempotencyKey, concurrent) | ❌ Second request gets 500 | ✅ Second request gets `idempotent: true` + original result |
| Network failure during transaction (provider hangs) | ⚠️ Holds Mongo transaction + lock for full duration; may hit 60s ceiling | ✅ No transaction held; provider timeout governs, debit already safely committed and reversible |
| Provider failure (clear error response) | ✅ Refunded via transaction rollback path | ✅ Refunded via explicit `$inc` reversal — same outcome, more robust to process death |
| Concurrent requests, same reseller | ⚠️ Serialize on document lock, no retry on `WriteConflict` | ✅ Each debit is an independent atomic `$inc`; no lock contention |
| Invalid API key | ✅ 401 | Unchanged |
| Unauthorized reseller access (wrong key for resource) | ✅ Scoped by `reseller` field on every query | Unchanged |
| Wallet insufficient balance | ✅ Checked, but as a separate read before debit (small race window) | ✅ Checked atomically as part of the debit itself — race eliminated |
| Race condition: debit vs. simultaneous admin adjustment | ❌ Both read-then-write; one can be lost | ✅ Both atomic `$inc`; no lost updates |
| Process crash after provider success, before commit | ❌ Reseller never charged despite delivery | ✅ Debit already committed before provider call; crash mid-call can't undo it |
| Webhook double-delivery (Payvessel retries) | ✅ Idempotency via `ResellerWalletFunding` unique ref — but credit happens before the ledger row, so a crash between them risks double-credit | ✅ Ledger row written first; credit only follows a successful ledger write |

---

## Final Output Recap & Migration Plan

### Migration plan (no production downtime, no breaking changes to the public API contract)

1. **Phase 0 — Zero-risk deletions/cleanup (ship immediately):**
   - Delete `walletFundWebhook` from `resellerDashboardController.js` (unused, dangerous).
   - Remove the unused `resellerAuthRateLimiter` export, keep the one actually wired.
   - Remove or wire up `verifyHash()` — pick one path in `resellerAuthMiddleware.js`.

2. **Phase 1 — Webhook hardening (no schema change):**
   - Fail-closed signature checks when no secret is configured, in production.
   - Reorder wallet-funding webhook: write `ResellerWalletFunding` row first, credit second.
   - Add account-number lookup before email fallback.
   - Add `timeout: 15_000` to the Inlomax cable call.

3. **Phase 2 — Idempotency race fix (no schema change):**
   - Catch `E11000` in `buyData`/`buyAirtime`/`buyCable`, return the existing transaction as `idempotent: true` instead of 500.

4. **Phase 3 — Transaction-flow rewrite (the only phase touching the hot path):**
   - Replace the read-balance-then-transaction pattern with the atomic-debit → external-call → atomic-finalize sequence (Step 3).
   - Roll out behind a feature flag or to `buyAirtime` first (lowest blast radius, simplest provider integration), validate in production with real traffic for a few days, then apply the same pattern to `buyData` and `buyCable`.
   - The external API request/response shape does not change — this is purely internal. No reseller-facing migration needed for this phase.

5. **Phase 4 — Reconciliation + admin audit ledger (additive, no risk to existing flows):**
   - Add the reseller-transaction reconciliation cron.
   - Convert `adjustResellerWallet` to atomic `$inc` + ledger row.

6. **Phase 5 — Public-facing additions (purely additive):**
   - Webhook delivery to resellers for transaction state changes.
   - `error.code` field alongside `message` in error responses (additive field, doesn't break existing consumers parsing `message`).

Each phase is independently shippable and reversible. Nothing in Phases 0–2 and 4–5 changes any response shape resellers depend on; Phase 3 changes internal implementation only.

---

*Assumptions made while reading the codebase, labeled explicitly:* I assumed MongoDB is deployed as a replica set (required for the `mongoose.startSession()` transactions already in use elsewhere in your codebase — if it isn't, the *current* code wouldn't work at all, so this should already be true). I assumed `INLOMAX_API_KEY` and the Payvessel env vars are correctly set in your Vercel project, consistent with the inconsistent naming (`PAYVSSEL_*` vs `PAYVESSEL_*`) I found across files — that naming inconsistency itself is worth normalizing in a later cleanup pass, but I left it out of scope here since it's not a reseller-specific security issue.
