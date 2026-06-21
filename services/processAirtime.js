// services/processAirtime.js
import axios from "axios";

/**
 * Calls the Inlomax airtime API and returns a normalized result shape that
 * the transaction engine understands: { status, message, providerReference, raw }.
 * Only throws for genuine transport-level failures (network error, timeout,
 * non-2xx HTTP); business-level success/pending/failed is always returned,
 * never thrown, so callers can branch on it explicitly instead of relying
 * on try/catch control flow for normal outcomes.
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
    // Transport-level failure (network down, timeout, DNS, 5xx with no
    // usable body). The caller (transaction engine) treats any thrown
    // error here as "failed" and refunds automatically.
    throw new Error(error.response?.data?.message || error.message || "Airtime purchase failed");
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
