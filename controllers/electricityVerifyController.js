// controllers/electricityVerifyController.js
import { validationResult } from "express-validator";
import { getDiscoByCode } from "../config/electricityDiscos.js";
import { verifyMeter } from "../services/processElectricity.js";

export const VerifyMeterController = async (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    return res.status(400).json({ errors: errors.array() });
  }
  try {
    const { disco, meterNum, meterType } = req.body;

    if (!disco || !meterNum || !meterType) {
      return res.status(400).json({ status: "error", message: "Disco, meter number, and meter type are required" });
    }
    if (![1, 2].includes(Number(meterType))) {
      return res.status(400).json({ status: "error", message: "meterType must be 1 (prepaid) or 2 (postpaid)" });
    }
    if (!/^\d{10,}$/.test(meterNum)) {
      return res.status(400).json({ status: "error", message: "Invalid meter number" });
    }

    const discoEntry = getDiscoByCode(disco);
    if (!discoEntry) {
      return res.status(400).json({ status: "error", message: "Unknown disco" });
    }

    const result = await verifyMeter(discoEntry.serviceID, meterNum, Number(meterType));

    return res.json({
      status: "success",
      customerName: result.customerName,
    });
  } catch (error) {
    console.error("Meter verify error:", error.message);
    return res.status(500).json({ status: "error", message: error.message || "Server error, please try again" });
  }
};