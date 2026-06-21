import mongoose from "mongoose";

const autoPurchaseSchema = new mongoose.Schema(
  {
    user: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true, // 🔥 faster queries
    },

    serviceType: {
      type: String,
      enum: ["data", "airtime"],
      required: true,
    },

    phone: {
      type: String,
      required: true,
    },

    planId: {
      type: String,
      required: function () {
        return this.serviceType === "data";
      },
    },

    // Required for airtime auto-purchases (data plans have a fixed price
    // looked up from DataPlan by planId at execution time instead — see
    // cron/autoPurchaseCron.js).
    amount: {
      type: Number,
      required: function () {
        return this.serviceType === "airtime";
      },
      min: 50,
      max: 10000,
    },

    schedule: {
      type: String,
      enum: ["daily", "weekly", "monthly"],
      required: true,
    },

    time: {
      type: String, // 🔥 store "08:00"
      required: true,
    },

    nextRun: {
      type: Date,
      required: true,
      index: true, // 🔥 important for cron performance
    },

    lastRun: {
      type: Date,
    },

    isActive: {
      type: Boolean,
      default: true,
    },

    retryCount: {
      type: Number,
      default: 0,
    },

    lastError: {
      type: String,
    },
  },
  {
    timestamps: true,
  }
);

const AutoPurchase = mongoose.model("AutoPurchase", autoPurchaseSchema);

export default AutoPurchase;