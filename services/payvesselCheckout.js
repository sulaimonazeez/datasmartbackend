// PayVessel hosted checkout (bank transfer) for one-off payments such as the tenant setup fee.
// Docs: https://docs.payvessel.com/api-reference/transactions/initialize-payment
//       https://docs.payvessel.com/api-reference/transactions/verify-payment
// The docs contradict themselves in places (field names, status casing, amount units),
// so parsing below is deliberately tolerant and the controller double-checks amount and currency.
import axios from "axios";
import { credentials } from "./payvesselVirtualAccount.js";

const BASE = (process.env.PAYVESSEL_BASE_URL || "https://api.payvessel.com").replace(/\/+$/, "");

function authHeaders() {
  const { apiKey, secret } = credentials();
  if (!apiKey || !secret) return null;
  // api-secret is sent as-is, without a "Bearer " prefix
  return { "api-key": apiKey, "api-secret": secret, "Content-Type": "application/json" };
}

// Returns { checkoutUrl, providerRef } or { failed: true, httpStatus, detail }. Never throws.
export async function initializeCheckout({ amount, reference, name, email, phone, redirectUrl, timeoutMs = 10000 }) {
  const headers = authHeaders();
  if (!headers) return { failed: true, httpStatus: null, detail: "PayVessel is not configured" };

  const body = {
    amount: Number(amount).toFixed(2),
    currency: "NGN",
    channels: ["BANK_TRANSFER"],
    customer_name: name,
    customer_email: email,
    customer_phone_number: phone,
    reference,
  };
  if (redirectUrl) body.redirect_url = redirectUrl;

  try {
    const res = await axios.post(`${BASE}/pms/transactions/initialize/`, body, {
      headers,
      timeout: timeoutMs,
      signal: AbortSignal.timeout(timeoutMs + 1000),
    });
    const d = res.data?.data || {};
    const checkoutUrl = String(d.checkout_url || d.authorization_url || "");
    const providerRef = String(d.transaction_ref || d.reference || reference);
    if (!/^https:\/\//.test(checkoutUrl)) {
      console.error("[CHECKOUT] no usable checkout url:", JSON.stringify(res.data)?.slice(0, 400));
      return { failed: true, httpStatus: res.status, detail: res.data };
    }
    return { checkoutUrl, providerRef };
  } catch (error) {
    const detail = error.response?.data || error.message;
    console.error("[CHECKOUT] initialize error:", error.response?.status || error.code || "", JSON.stringify(detail)?.slice(0, 400));
    return { failed: true, httpStatus: error.response?.status || null, detail };
  }
}

// Returns { status: "success" | "pending" | "failed", amount, currency, ref }
// or { failed: true, httpStatus, detail } when PayVessel can't be reached or doesn't know the reference.
export async function verifyPayment(ref, timeoutMs = 10000) {
  const headers = authHeaders();
  if (!headers) return { failed: true, httpStatus: null, detail: "PayVessel is not configured" };
  try {
    const res = await axios.get(`${BASE}/pms/transactions/${encodeURIComponent(ref)}/confirm/`, {
      headers,
      timeout: timeoutMs,
      signal: AbortSignal.timeout(timeoutMs + 1000),
    });
    const d = res.data?.data || {};
    const raw = String(d.status || "").toLowerCase();
    let status = "pending";
    if (["success", "successful", "completed", "paid"].includes(raw)) status = "success";
    else if (["failed", "cancelled", "canceled", "abandoned", "declined"].includes(raw)) status = "failed";
    return {
      status,
      amount: Number(String(d.amount ?? "").replace(/,/g, "")),
      currency: String(d.currency || d.order?.currency || ""),
      ref: String(d.transaction_ref || d.reference || ""),
    };
  } catch (error) {
    const detail = error.response?.data || error.message;
    console.error("[CHECKOUT] verify error:", error.response?.status || error.code || "", JSON.stringify(detail)?.slice(0, 300));
    return { failed: true, httpStatus: error.response?.status || null, detail };
  }
}
