// services/providerErrors.js
//
// Single shared definition of "we don't actually know what happened."
//
// Every provider call (airtime, data, cable, electricity) can fail in two
// fundamentally different ways, and they must never be treated the same:
//
//   1. CONFIRMED failure — Inlomax's server received the request and
//      explicitly said no (4xx with a body, or a business-level
//      "status": "failed" in a 2xx response). We KNOW the money should
//      be refunded.
//
//   2. UNKNOWN — the request timed out, the connection dropped, DNS
//      failed, or Inlomax's infra 5xx'd. We have NO IDEA whether the
//      provider actually processed the request before we lost the
//      response. Refunding here risks paying the user back for a
//      service they already received, on top of what we already paid
//      the provider — this is the exact leak found in production on
//      2026-07-17 (data purchase, "timeout of 25000ms exceeded",
//      refunded instantly, user had already received the bundle).
//
// transactionEngine.js must NEVER refund on case 2. It leaves the
// purchase in "processing" and lets reconcileStuckPurchases.js resolve
// it after the grace period.

export class ProviderUnknownError extends Error {
  constructor(message) {
    super(message);
    this.name = "ProviderUnknownError";
    this.code = "PROVIDER_UNKNOWN";
  }
}

export function isTransportFailure(error) {
  return (
    !error.response ||
    error.code === "ECONNABORTED" ||
    error.code === "ECONNRESET" ||
    error.code === "ETIMEDOUT" ||
    error.code === "ENOTFOUND" ||
    error.code === "EAI_AGAIN" ||
    (error.response && error.response.status >= 500)
  );
}

export function throwClassified(error, fallbackMessage) {
  if (isTransportFailure(error)) {
    throw new ProviderUnknownError(error.message || fallbackMessage);
  }
  throw new Error(error.response?.data?.message || error.message || fallbackMessage);
}
