// services/processAirtime.js
import axios from "axios";
import { throwClassified } from "./providerErrors.js";

/**
 * Calls the Inlomax airtime API and returns a normalized result shape that
 * the transaction engine understands: { status, message, providerReference, raw }.
 *
 * Throws ProviderUnknownError for transport-level uncertainty (timeout,
 * connection reset, DNS failure, 5xx) — transactionEngine.js must NEVER
 * refund on this, since the provider may have already processed the
 * request before we lost the response.
 *
 * Throws a plain Error only when Inlomax's server actually responded and
 * explicitly rejected the request (4xx) — a case we're certain about.
 */
export const purchaseAirtime = async (serviceID, phoneNumber, amount) => {
  let response;
  try {
    response = await axios.post(
      "https://inlomax.com/api/airtime",
      { serviceID, mobileNumber: phoneNumber, amount },
      {
        headers: {
          Authorization: `Token ${process.env.INLOMAX_API_KEY}`,
          "Content-Type": "application/json",
        },
        timeout: 25_000,
      }
    );
  } catch (error) {
    console.error("❌ Error purchasing airtime:", error.response?.data || error.message);
    throwClassified(error, "Airtime purchase failed");
  }

  const data = response.data;
  console.log("📡 AIRTIME RESPONSE:", data);

  const rawStatus = (data?.status || data?.Status || data?.code || "").toString().toLowerCase();
  let status;
  if (rawStatus === "success") status = "success";
  else if (rawStatus === "pending" || rawStatus === "processing") status = "pending";
  else status = "failed";

  return {
    status,
    message: data?.message || data?.Message || (status === "success" ? "Airtime purchase successful" : "Airtime purchase failed"),
    providerReference: data?.data?.reference || data?.reference,
    raw: data,
  };
};
