// services/processAirtime.js
import axios from "axios";
import { throwClassified } from "./providerErrors.js";

export const purchaseAirtime = async (serviceID, phoneNumber, amount, reference) => {
  let response;
  try {
    response = await axios.post(
      "https://inlomax.com/api/airtime",
      { serviceID, mobileNumber: phoneNumber, amount, reference },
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
