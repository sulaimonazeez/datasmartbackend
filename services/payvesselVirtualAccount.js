// Shared PayVessel "customer reserved account" helper (STATIC accounts).
// Docs: https://docs.payvessel.com/api-reference/virtual-accounts/create-virtual-account
import axios from "axios";

const BASE = (process.env.PAYVESSEL_BASE_URL || "https://api.payvessel.com").replace(/\/+$/, "");

// 9Payment Service Bank: STATIC accounts need no BVN/NIN (30,000 NGN daily receive limit).
export const DEFAULT_BANK_CODE = "120001";

const first = (...v) => String(v.find((x) => x && String(x).trim()) || "").trim();

export function credentials() {
  return {
    apiKey: first(process.env.PAYVSSEL_APIKEY, process.env.PAYVESSEL_API_KEY),
    // PayVessel expects the secret as-is (PVSECRET-...), without a "Bearer " prefix.
    secret: first(
      process.env.PAYVESSEL_SECRET_KEY,
      process.env.PAYVSSEL_SECRETKEY,
      process.env.PAVSSEL_SECRETKEY
    ).replace(/^Bearer\s+/i, ""),
    businessId: first(process.env.BUSSINESS_ID, process.env.PAYVESSEL_BUSINESS_ID, process.env.BUSINESS_ID),
  };
}

// Returns { status, data } on success (data.banks is always an array),
// or { failed: true, httpStatus, detail } on any failure. Never throws.
export async function createStaticVirtualAccount({
  email, name, phoneNumber, bvn, nin, bankCode = DEFAULT_BANK_CODE, timeoutMs = 8000,
}) {
  const { apiKey, secret, businessId } = credentials();
  const missing = [!apiKey && "api key", !secret && "api secret", !businessId && "business id"].filter(Boolean);
  if (missing.length) {
    console.error("[VA] PayVessel not configured, missing:", missing.join(", "));
    return { failed: true, httpStatus: null, detail: `PayVessel not configured: missing ${missing.join(", ")}` };
  }

  const body = { email, name, phoneNumber, bankcode: [bankCode], account_type: "STATIC", businessid: businessId };
  if (bvn) body.bvn = String(bvn);
  if (nin) body.nin = String(nin);

  try {
    const res = await axios.post(`${BASE}/pms/api/external/request/customerReservedAccount/`, body, {
      headers: { "api-key": apiKey, "api-secret": secret, "Content-Type": "application/json" },
      timeout: timeoutMs,
      signal: AbortSignal.timeout(timeoutMs + 1000), // hard stop even if the socket never answers
    });
    const raw = res.data?.banks;
    const banks = (Array.isArray(raw) ? raw : raw ? [raw] : []).filter((b) => b && b.accountNumber);
    if (!banks.length) {
      console.error("[VA] No account number in PayVessel response:", JSON.stringify(res.data)?.slice(0, 500));
      return { failed: true, httpStatus: res.status, detail: res.data };
    }
    return { status: res.status, data: { ...res.data, banks } };
  } catch (error) {
    const detail = error.response?.data || error.message;
    console.error("[VA] PayVessel error:", error.response?.status || error.code || "", JSON.stringify(detail)?.slice(0, 500));
    return { failed: true, httpStatus: error.response?.status || null, detail };
  }
}
