// models/Promotion.js
//
// A Promotion is the campaign definition — what kind of discount, how much,
// which services it applies to, and when it's active. Everything an admin
// configures lives here; no promotion logic is ever hardcoded in a
// controller. Adding a new promotion is a document insert, not a deploy.
//
// This is intentionally the smallest schema that supports the FIRST real
// promo type (percentage_discount) while leaving room to add more `type`
// values later without a migration — each new type just interprets `value`
// and `maxDiscountAmount` differently, or ignores them if not applicable.

import mongoose from "mongoose";
import { registerModel } from "../admin/adminRegistry.js";

const promotionSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true },
    description: { type: String, default: "" },

    // Extensible enum. Only "percentage_discount" is actually wired up in
    // this first slice — the rest are reserved so the schema doesn't need
    // to change shape when they're implemented.
    type: {
      type: String,
      enum: [
        "percentage_discount",
        "fixed_discount",
        "cashback",
        "wallet_reward",
        "free_product",
      ],
      required: true,
    },

    // Meaning depends on `type`. For percentage_discount: value = 10 means 10%.
    value: { type: Number, required: true, min: 0 },

    // Hard ceiling on discount amount regardless of percentage — prevents
    // a large purchase from generating an unbounded discount.
    maxDiscountAmount: { type: Number, default: null },

    // Empty array = applies to all services. Otherwise restricts to a
    // subset, e.g. ["airtime", "data"].
    applicableServices: {
      type: [String],
      enum: ["airtime", "data", "cable", "electricity"],
      default: [],
    },

    status: {
      type: String,
      enum: ["active", "paused", "expired", "scheduled"],
      default: "scheduled",
      index: true,
    },

    startsAt: { type: Date, required: true },
    endsAt: { type: Date, required: true },

    // Composable validation rules for THIS promotion. Kept embedded (not a
    // separate collection) for the first slice — split into a standalone
    // PromotionRule collection later only if rules genuinely need to be
    // shared/reused across multiple promotions.
    rules: {
      minPurchaseAmount: { type: Number, default: 0 },
      maxPurchaseAmount: { type: Number, default: null },
      newUsersOnly: { type: Boolean, default: false },
    },

    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
  },
  { timestamps: true }
);

promotionSchema.index({ status: 1, startsAt: 1, endsAt: 1 });

const Promotion = mongoose.model("Promotion", promotionSchema);
registerModel("Promotion", Promotion);
export default Promotion;
