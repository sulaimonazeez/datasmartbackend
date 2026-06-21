// services/processData.js
import axios from "axios";

/**
 * Calls the Inlomax data API and returns a normalized result shape that the
 * transaction engine understands: { status, message, providerReference, raw }.
 * Only throws for genuine transport-level failures; business-level
 * success/pending/failed is always returned, never thrown.
 */
export const purchaseData = async (serviceID, phoneNumber) => {
  let response;
  try {
    response = await axios.post(
      "https://inlomax.com/api/data",
      { serviceID, mobileNumber: phoneNumber },
      {
        headers: {
          Authorization: `Token ${process.env.INLOMAX_API_KEY}`,
          "Content-Type": "application/json",
        },
        timeout: 25_000,
      }
    );
  } catch (error) {
    console.error("❌ Error purchasing data:", error.response?.data || error.message);
    throw new Error(error.response?.data?.message || error.message || "Data purchase failed");
  }

  const data = response.data;
  console.log("📡 INLOMAX RESPONSE:", data);

  const rawStatus = (data?.status || data?.Status || "").toString().toLowerCase();
  let status;
  if (rawStatus === "success") status = "success";
  else if (rawStatus === "pending" || rawStatus === "processing") status = "pending";
  else if (rawStatus === "failed" || rawStatus === "error" || !data) status = "failed";
  else status = "success"; // unrecognized-but-present status, assume provider's default success shape

  return {
    status,
    message: data?.message || data?.Message || (status === "success" ? "Data purchase successful" : "Data purchase failed"),
    providerReference: data?.reference || data?.data?.reference,
    raw: data,
  };
};
