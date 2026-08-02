// services/inlomaxRequery.js
import axios from "axios";

export const requeryInlomaxTransaction = async (purchase) => {
  // Use clientReference (our generated ref sent to Inlomax) first
  // Fall back to reference if clientReference not set (old purchases)
  const ref = purchase.clientReference || purchase.reference;

  try {
    const res = await axios.post(
      "https://inlomax.com/api/transaction",
      { reference: ref },
      {
        headers: {
          Authorization: `Token ${process.env.INLOMAX_API_KEY}`,
          "Content-Type": "application/json",
        },
        timeout: 10_000,
      }
    );

    const data = res.data;
    console.log(`[requery] ${ref}:`, data);

    const rawStatus = (data?.status || "").toString().toLowerCase();

    if (rawStatus === "success") return "success";
    if (rawStatus === "failed" || rawStatus === "error") return "failed";
    if (rawStatus === "pending" || rawStatus === "processing") return "processing";

    return null;
  } catch (err) {
    console.error(`[requery] Could not reach Inlomax for ${ref}:`, err.message);
    return null;
  }
};
