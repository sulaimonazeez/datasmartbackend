// services/processCable.js
import axios from "axios";

/**
 * Calls the Inlomax cable subscription API and returns a normalized result
 * shape that the transaction engine understands:
 * { status, message, providerReference, raw }.
 *
 * Previously this call lived inline in cablePaymentControllers.js with the
 * API token hardcoded directly in source ("Token 3bfi9t7sg..."). Moved here
 * to match the airtime/data services and to read the token from
 * INLOMAX_API_KEY like everything else does — a hardcoded secret in source
 * is a real exposure risk (visible to anyone with repo access, picked up by
 * secret scanners, can't be rotated without a code change).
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
    throw new Error(error.response?.data?.message || error.message || "Cable subscription failed");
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
