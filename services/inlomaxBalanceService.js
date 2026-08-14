// services/inlomaxBalanceService.js
//
// Checks your Inlomax wallet balance (the account that actually pays for
// airtime/data), so purchases can be pre-flighted BEFORE debiting the
// user's in-app wallet — avoiding the debit -> provider-call -> refund
// churn for the common "Inlomax is low" case, and avoiding Inlomax's raw
// API error ever reaching a user.
//
// Caching, and why 5s is safe here:
//   This is checked on-demand (the first purchase request that needs it
//   triggers a live call), not on a fixed schedule. The result is cached
//   in memory for CACHE_TTL_MS. Any other purchase requests arriving
//   within that window reuse the cached figure instead of each firing
//   their own call to Inlomax — this is what keeps concurrent purchases
//   fast. Once the TTL expires, the next purchase request naturally
//   triggers a fresh live check. No cron needed: the cache is always at
//   least as fresh as "since the last purchase attempt", which is exactly
//   when freshness actually matters.
//
// Fail-open vs fail-closed:
//   If the Inlomax balance check itself fails (network error, timeout,
//   bad response), we deliberately do NOT block the purchase — we log it,
//   alert you, and let the transaction engine proceed as normal. Blocking
//   every purchase because a balance CHECK failed would take down your
//   whole storefront over a monitoring hiccup. The actual purchase call
//   later will fail loudly (and get refunded) if Inlomax truly can't
//   fulfil it — this check is an optimization to catch the common case
//   early, not the sole safety net.

import axios from "axios";
import { sendInlomaxLowBalanceEmail, sendInlomaxBalanceCheckFailedEmail } from "./emailService.js";

const BALANCE_URL = "https://inlomax.com/api/balance";
const CACHE_TTL_MS = 5000;

let cachedFunds = null;
let cachedAt = 0;
let inFlightRequest = null; // de-dupes simultaneous cache-misses into one live call

const ADMIN_ALERT_EMAIL = () => process.env.ADMIN_ALERT_EMAIL;
// Don't spam an email on every single low-balance purchase attempt —
// once every 10 minutes is plenty for you to "take action and fund Inlomax".
const LOW_BALANCE_ALERT_COOLDOWN_MS = 10 * 60 * 1000;
let lastLowBalanceAlertAt = 0;

/**
 * Returns the current Inlomax wallet balance (funds), using a short cache.
 * Never throws — on failure, returns { funds: null, error } so callers can
 * decide to fail-open.
 */
export async function getInlomaxBalance() {
  const now = Date.now();
  if (cachedFunds !== null && now - cachedAt < CACHE_TTL_MS) {
    return { funds: cachedFunds, cached: true };
  }

  // If a live check is already in flight (e.g. two purchases landed at
  // the same instant right as the cache expired), reuse that same
  // in-flight promise instead of firing a second concurrent call.
  if (inFlightRequest) {
    return inFlightRequest;
  }

  inFlightRequest = (async () => {
    try {
      const response = await axios.get(BALANCE_URL, {
        headers: {
          Authorization: `Token ${process.env.INLOMAX_API_KEY}`,
          "Content-Type": "application/json",
        },
        timeout: 2000, // short — this sits in front of a user-facing purchase request
      });
      const funds = Number(response.data?.data?.funds);
      if (!Number.isFinite(funds)) {
        throw new Error("Unexpected balance response shape");
      }
      cachedFunds = funds;
      cachedAt = Date.now();
      return { funds, cached: false };
    } catch (err) {
      console.error("[INLOMAX BALANCE] Check failed:", err.response?.data || err.message);
      alertBalanceCheckFailed(err.response?.data || { error: err.message }).catch(() => {});
      // Do not poison the cache with a failure — leave cachedFunds as-is
      // so a transient blip doesn't force every subsequent request to
      // fail-open blindly; if we have a recent-ish cached value, prefer it.
      if (cachedFunds !== null) {
        return { funds: cachedFunds, cached: true, staleOnError: true };
      }
      return { funds: null, error: err.message };
    } finally {
      inFlightRequest = null;
    }
  })();

  return inFlightRequest;
}

/**
 * Pre-flight check: is Inlomax funds sufficient for this purchase amount?
 * Fails OPEN (returns { sufficient: true }) if the balance check itself
 * couldn't be completed — see file header for reasoning.
 */
export async function checkInlomaxSufficientFor(amount) {
  const { funds, error, cached, staleOnError } = await getInlomaxBalance();

  if (funds === null) {
    // Couldn't determine balance at all (no cache to fall back on either).
    // Fail open — let the real purchase attempt be the judge, since we
    // have no signal to act on either way.
    return { sufficient: true, unknown: true };
  }

  const sufficient = funds >= Number(amount);
  if (!sufficient) {
    alertLowBalance({ funds, amount }).catch(() => {});
  }
  return { sufficient, funds, cached, staleOnError };
}

/**
 * Called by the transaction engine after a LIVE provider call fails with
 * PROVIDER_LOW_BALANCE (i.e. Inlomax rejected the actual purchase, not
 * just the pre-flight check). Reuses the same admin email + cooldown as
 * alertLowBalance() above so a burst of failing purchases still only
 * sends one email per LOW_BALANCE_ALERT_COOLDOWN_MS window.
 */
export async function alertLowProviderBalance({ amount, originalMessage } = {}) {
  const to = ADMIN_ALERT_EMAIL();
  if (!to) return;
  const now = Date.now();
  if (now - lastLowBalanceAlertAt < LOW_BALANCE_ALERT_COOLDOWN_MS) return; // cooldown
  lastLowBalanceAlertAt = now;
  try {
    await sendInlomaxLowBalanceEmail({
      to,
      funds: cachedFunds,
      amount,
      note: originalMessage ? `Provider rejected purchase: ${originalMessage}` : undefined,
    });
  } catch (e) {
    console.error("[INLOMAX BALANCE] Failed to send provider-rejected low-balance alert email:", e.message);
  }
}

async function alertLowBalance({ funds, amount }) {
  const to = ADMIN_ALERT_EMAIL();
  if (!to) return;
  const now = Date.now();
  if (now - lastLowBalanceAlertAt < LOW_BALANCE_ALERT_COOLDOWN_MS) return; // cooldown
  lastLowBalanceAlertAt = now;
  try {
    await sendInlomaxLowBalanceEmail({ to, funds, amount });
  } catch (e) {
    console.error("[INLOMAX BALANCE] Failed to send low-balance alert email:", e.message);
  }
}

async function alertBalanceCheckFailed(raw) {
  const to = ADMIN_ALERT_EMAIL();
  if (!to) return;
  try {
    await sendInlomaxBalanceCheckFailedEmail({ to, raw });
  } catch (e) {
    console.error("[INLOMAX BALANCE] Failed to send check-failed alert email:", e.message);
  }
}