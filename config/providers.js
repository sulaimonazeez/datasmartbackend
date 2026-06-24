// config/providers.js
//
// SECURITY FIX: The Inlomax API token is now loaded from an environment
// variable (INLOMAX_API_KEY) instead of being hardcoded in source.
// Rotate the old token in your Inlomax dashboard immediately after
// deploying this change, then set the new one as an env var.
//
// Required env var:
//   INLOMAX_API_KEY=<your token from inlomax dashboard>

if (!process.env.INLOMAX_API_KEY) {
  console.error(
    "[STARTUP] CRITICAL: INLOMAX_API_KEY environment variable is not set. " +
    "Provider API calls will fail. Set this in your Vercel/server environment."
  );
}

export default {
  inlomax: {
    baseURL: "https://inlomax.com/api",
    endpoints: {
      data: "/services",
      cable: "/cable",
    },
    headers: {
      Authorization: `Token ${process.env.INLOMAX_API_KEY || ""}`,
      "Content-Type": "application/json",
    },

    // Transform DATA PLANS
    transformResponse: (response) => {
      if (!response || response.status !== "success" || !response.data?.dataPlans?.length) {
        console.log("⚠️ Invalid or empty Inlomax dataPlans");
        return [];
      }

      const plans = response.data.dataPlans.map((item) => ({
        provider: "inlomax",
        network: item.network || "",
        serviceID: item.serviceID,
        dataPlan: item.dataPlan,
        amount: parseFloat(String(item.amount).replace(/,/g, "")),
        dataType: item.dataType || "",
        validity: item.validity || "",
        endpoint: "inlomax/services",
        config: item,
      }));

      return plans;
    },

    // Transform Cable TV Plans
    transformCableResponse: (response) => {
      if (!response || response.status !== "success" || !response.data?.cablePlans?.length) {
        console.log("⚠️ Invalid or empty Inlomax cablePlans");
        return [];
      }

      return response.data.cablePlans.map((item) => ({
        provider: "inlomax",
        serviceID: item.serviceID,
        cablePlan: item.cablePlan,
        cable: item.cable,
        amount: parseFloat(String(item.amount).replace(/,/g, "")),
        discount: item.discount ? Number(item.discount) : 0,
      }));
    },
  },
};
