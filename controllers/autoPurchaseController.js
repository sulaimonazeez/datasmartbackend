import AutoPurchase from "../models/AutoPurchase.js";

export const createAutoPurchase = async (req, res) => {
  try {
    const { serviceType, phone, planId, schedule, time, amount } = req.body;

    console.log("BODY:", req.body);
    console.log("USER:", req.user);

    // ✅ Validate fields
    if (!serviceType || !phone || !schedule || !time) {
      return res.status(400).json({
        success: false,
        message: "Missing required fields",
      });
    }

    // ✅ Validate planId ONLY for data
    if (serviceType === "data" && !planId) {
      return res.status(400).json({
        success: false,
        message: "Plan is required for data purchase",
      });
    }

    // ✅ Validate amount ONLY for airtime — data plans have a fixed price
    // resolved from DataPlan at execution time, but airtime has none, so
    // it must be captured here. Without this the cron previously had
    // nothing reliable to charge the wallet for.
    if (serviceType === "airtime") {
      const numericAmount = Number(amount);
      if (!Number.isFinite(numericAmount) || numericAmount < 50 || numericAmount > 10000) {
        return res.status(400).json({
          success: false,
          message: "A valid amount between ₦50 and ₦10,000 is required for airtime auto-purchase",
        });
      }
    }

    // ✅ Safe time parsing
    let hours = 8;
    let minutes = 0;

    if (time && time.includes(":")) {
      const parts = time.split(":");
      hours = Number(parts[0]);
      minutes = Number(parts[1]);
    }

    const now = new Date();
    const nextRun = new Date();

    nextRun.setHours(hours);
    nextRun.setMinutes(minutes);
    nextRun.setSeconds(0);

    if (nextRun <= now) {
      nextRun.setDate(nextRun.getDate() + 1);
    }

    // ✅ Create schedule
    const auto = await AutoPurchase.create({
      user: req.user?.id, // safe access
      serviceType,
      phone,
      planId: planId || null,
      amount: serviceType === "airtime" ? Number(amount) : undefined,
      schedule,
      time,
      nextRun,
    });

    return res.status(201).json({
      success: true,
      message: "Schedule created successfully",
      data: auto,
    });

  } catch (error) {
    console.error("AUTO PURCHASE ERROR:", error);

    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};


export const getAutoPurchaseList = async (req, res) => {
  try {
    const userId = req.user?.id;

    const schedules = await AutoPurchase.find({ user: userId })
      .sort({ createdAt: -1 });

    res.json({
      success: true,
      schedules,
    });

  } catch (err) {
    console.error("FETCH AUTO LIST ERROR:", err.message);
    res.status(500).json({ message: err.message });
  }
};

export const toggleAutoPurchase = async (req, res) => {
  try {
    const { id } = req.params;
    const userId = req.user?.id;

    const schedule = await AutoPurchase.findOne({
      _id: id,
      user: userId,
    });

    if (!schedule) {
      return res.status(404).json({ message: "Schedule not found" });
    }

    // 🔄 toggle
    schedule.isActive = !schedule.isActive;
    await schedule.save();

    res.json({
      success: true,
      message: `Schedule ${schedule.isActive ? "activated" : "paused"}`,
      data: schedule,
    });

  } catch (err) {
    console.error("TOGGLE ERROR:", err.message);
    res.status(500).json({ message: err.message });
  }
};


export const deleteAutoPurchase = async (req, res) => {
  try {
    const { id } = req.params;
    const userId = req.user?.id;

    const deleted = await AutoPurchase.findOneAndDelete({
      _id: id,
      user: userId,
    });

    if (!deleted) {
      return res.status(404).json({ message: "Schedule not found" });
    }

    res.json({
      success: true,
      message: "Schedule deleted successfully",
    });

  } catch (err) {
    console.error("DELETE ERROR:", err.message);
    res.status(500).json({ message: err.message });
  }
};