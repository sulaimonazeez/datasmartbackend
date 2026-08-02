// services/processCable.js
import axios from "axios";
import { throwClassified } from "./providerErrors.js";

export const purchaseCable = async (serviceID, iucNum, reference) => {
  let response;
  try {
    response = await axios.post(
      "https://inlomax.com/api/subcable",
      { serviceID, iucNum, reference },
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
