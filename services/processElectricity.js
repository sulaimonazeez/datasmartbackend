// services/processElectricity.js
import axios from "axios";
import { throwClassified } from "./providerErrors.js";

const HEADERS = {
  Authorization: `Token ${process.env.INLOMAX_API_KEY}`,
  "Content-Type": "application/json",
};

/**
 * Verifies a meter number against Inlomax and returns the customer name.
 * Not part of the transaction engine — this is a pre-payment lookup, no
 * money moves here, so a plain Error is always safe (nothing to refund).
 */
export const verifyMeter = async (serviceID, meterNum, meterType) => {
  let response;
  try {
    response = await axios.post(
      "https://inlomax.com/api/validatemeter",
      { serviceID, meterNum, meterType },
      { headers: HEADERS, timeout: 15_000 }
    );
  } catch (error) {
    console.error("❌ Error verifying meter:", error.response?.data || error.message);
    throw new Error(error.response?.data?.message || error.message || "Meter verification failed");
  }

  const data = response.data;
  console.log("⚡ METER VERIFY RESPONSE:", data);

  const ok = (data?.status || "").toString().toLowerCase() === "success";
  if (!ok) {
    throw new Error(data?.message || "Could not verify meter number");
  }

  return {
    customerName: data?.data?.customerName || null,
    raw: data,
  };
};

/**
 * Calls the Inlomax electricity payment API and returns a normalized
 * result shape that the transaction engine understands:
 * { status, message, providerReference, raw }.
 *
 * Throws ProviderUnknownError for transport-level uncertainty (timeout,
 * connection reset, DNS failure, 5xx) — transactionEngine.js must NEVER
 * refund on this.
 */
export const payElectricity = async (serviceID, meterNum, meterType, amount, requestId) => {
  let response;
  try {
    response = await axios.post(
      "https://inlomax.com/api/payelectric",
      { serviceID, meterNum, meterType, amount, "request-id": requestId },
      { headers: HEADERS, timeout: 25_000 }
    );
  } catch (error) {
    console.error("❌ Error paying electricity bill:", error.response?.data || error.message);
    throwClassified(error, "Electricity payment failed");
  }

  const data = response.data;
  console.log("⚡ ELECTRICITY PAY RESPONSE:", data);

  const rawStatus = (data?.status || "").toString().toLowerCase();
  let status;
  if (rawStatus === "success") status = "success";
  else if (rawStatus === "pending" || rawStatus === "processing") status = "pending";
  else status = "failed";

  return {
    status,
    message: data?.message || (status === "success" ? "Electricity payment successful" : "Electricity payment failed"),
    providerReference: data?.data?.reference,
    raw: data,
  };
};
