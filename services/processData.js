// services/processData.js
import axios from "axios";
import { throwClassified } from "./providerErrors.js";

export const purchaseData = async (serviceID, phoneNumber, reference) => {
  let response;
  try {
    response = await axios.post(
      "https://inlomax.com/api/data",
      { serviceID, mobileNumber: phoneNumber, reference },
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
    throwClassified(error, "Data purchase failed");
  }

  const data = response.data;
  console.log("📡 INLOMAX RESPONSE:", data);

  const rawStatus = (data?.status || data?.Status || "").toString().toLowerCase();
  let status;
  if (rawStatus === "success") status = "success";
  else if (rawStatus === "pending" || rawStatus === "processing") status = "pending";
  else if (rawStatus === "failed" || rawStatus === "error" || !data) status = "failed";
  else status = "success";

  return {
    status,
    message: data?.message || data?.Message || (status === "success" ? "Data purchase successful" : "Data purchase failed"),
    providerReference: data?.reference || data?.data?.reference,
    raw: data,
  };
};
