// services/processExam.js
import axios from "axios";

/**
 * Calls the Inlomax exam pin API and returns a normalized result shape
 * that the transaction engine understands: { status, message,
 * providerReference, raw }.
 */
export const purchaseExamPins = async (serviceID, quantity, requestId) => {
  let response;
  try {
    response = await axios.post(
      "https://inlomax.com/api/education",
      { serviceID, quantity, "request-id": requestId },
      {
        headers: {
          Authorization: `Token ${process.env.INLOMAX_API_KEY}`,
          "Content-Type": "application/json",
        },
        timeout: 25_000,
      }
    );
  } catch (error) {
    console.error("❌ Error purchasing exam pins:", error.response?.data || error.message);
    throw new Error(error.response?.data?.message || error.message || "Exam pin purchase failed");
  }

  const data = response.data;
  console.log("🎓 EXAM PIN RESPONSE:", data);

  const rawStatus = (data?.status || "").toString().toLowerCase();
  let status;
  if (rawStatus === "success") status = "success";
  else if (rawStatus === "pending" || rawStatus === "processing") status = "pending";
  else status = "failed";

  return {
    status,
    message: data?.message || (status === "success" ? "Exam pin purchase successful" : "Exam pin purchase failed"),
    providerReference: data?.data?.reference,
    raw: data, // pins array lives at raw.data.pins
  };
};