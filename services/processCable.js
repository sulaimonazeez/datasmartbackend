// services/processCable.js
import axios from "axios";
import { throwClassified } from "./providerErrors.js";

/**
 * Calls the Inlomax cable subscription API and returns a normalized result
 * shape that the transaction engine understands:
 * { status, message, providerReference, raw }.
 *
 * Throws ProviderUnknownError for transport-level uncertainty (timeout,
 * connection reset, DNS failure, 5xx) — transactionEngine.js must NEVER
 * refund on this.
 */
export const purchaseCable = async (serviceID, iucNum) => {
  let response;
  try {
    response = await axios.post(
      "https://inlomax.com/api/subcable",
      { serviceID, iucNum },
      {
        headers: {
          Authorization: `Token ${process.env.INLOMAX_API_KEY}`,
          "Content-Type": "application/json",
        },
        timeout: 25_000,
      }
    );
  } catch (error) {
    console.error("❌ Error purchasing cable subscription:", error.response?.data || error.message);
    throwClassified(error, "Cable subscription failed");
  }

  const data = response.data;
  console.log("📡 CABLE RESPONSE:", data);

  const rawStatus = (data?.status || data?.Status || "").toString().toLowerCase();
  let status;
  if (rawStatus === "success") status = "success";
  else if (rawStatus === "pending" || rawStatus === "processing") status = "pending";
  else status = "failed";

  return {
    status,
    message: data?.message || data?.Message || (status === "success" ? "Cable subscription successful" : "Cable subscription failed"),
    providerReference: data?.data?.reference || data?.reference,
    raw: data,
  };
};
