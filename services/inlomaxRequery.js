// services/inlomaxRequery.js
//
// Returns one of: "success" | "failed" | "processing" | "unknown"
//
// IMPORTANT (fixed 2026-07-26): this used to collapse anything that
// wasn't literally "success"/"pending"/"processing" into "failed" —
// which meant an UNRECOGNIZED reference (Inlomax responding "not found"
// or similar, because we never told them our reference at purchase
// time — see processData.js, which doesn't send one) got treated as a
// CONFIRMED failure and auto-refunded, even when the purchase had
// actually succeeded on Inlomax's side. "We don't know" and "we know it
// failed" must never be collapsed into the same outcome — this mirrors
// the exact ProviderUnknownError philosophy already used in
// providerErrors.js for the same reason.
//
// reconcileStuckPurchases.js must NEVER refund on "unknown" — only on
// an explicit "failed".

import axios from "axios";

// Response text patterns that mean "we don't recognize this reference"
// rather than "we processed this and it failed" — expand this list as
// you observe Inlomax's actual wording for unrecognized references.
const NOT_FOUND_PATTERNS = [
  /not\s*found/i,
  /does\s*not\s*exist/i,
  /invalid\s*reference/i,
  /no\s*(such\s*)?transaction/i,
  /unrecognized/i,
];

const isNotFoundResponse = (data) => {
  const text = `${data?.status || ""} ${data?.message || ""}`;
  return NOT_FOUND_PATTERNS.some((re) => re.test(text));
};

export const requeryInlomaxTransaction = async (purchase) => {
  const ref = purchase.clientReference || purchase.reference;

  try {
    const res = await axios.post(
      "https://inlomax.com/api/transaction",
      { reference: ref },
      {
        headers: {
          Authorization: `Token ${process.env.INLOMAX_API_KEY}`,
          "Content-Type": "application/json",
        },
        timeout: 10_000,
      }
    );

    const data = res.data;
    console.log(`[requery] ${ref}:`, data);

    // "Not found" ≠ "confirmed failed". We likely queried with OUR
    // internally-generated reference, which Inlomax never received in
    // the first place (see processData.js) — this tells us nothing
    // about whether the actual purchase succeeded or failed.
    if (isNotFoundResponse(data)) {
      console.warn(`[requery] ${ref}: reference not recognized by Inlomax — treating as UNKNOWN, not failed`);
      return "unknown";
    }

    const rawStatus = (data?.status || "").toString().toLowerCase();

    if (rawStatus === "success") return "success";
    if (rawStatus === "pending" || rawStatus === "processing") return "processing";
    if (rawStatus === "failed" || rawStatus === "error") return "failed";

    // Anything else we don't explicitly recognize — same caution.
    return "unknown";
  } catch (err) {
    console.error(`[requery] Could not reach Inlomax for ${ref}:`, err.message);
    return "unknown";
  }
};
