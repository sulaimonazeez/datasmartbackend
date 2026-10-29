import mongoose from "mongoose";
import { registerModel } from "../admin/adminRegistry.js";

// Admin-set profit rules for data plans.
// Lives in its own collection, separate from DataPlan, so the plan-sync cron
// (which rewrites DataPlan from the provider) can never overwrite or delete a rule.
// Priority when pricing a plan: plan rule > network rule > global rule.
const pricingRuleSchema = new mongoose.Schema(
  {
    scope:     { type: String, enum: ["global", "network", "plan"], required: true },
    network:   { type: String, trim: true, uppercase: true, default: "" }, // scope "network", e.g. MTN
    serviceID: { type: String, trim: true, default: "" },                  // scope "plan"
    mode:      { type: String, enum: ["flat", "percent"], required: true },
    value:     { type: Number, required: true, min: 0 },                   // NGN for flat, % for percent
    active:    { type: Boolean, default: true },
    note:      { type: String, default: "" },
  },
  { timestamps: true }
);

pricingRuleSchema.pre("validate", function (next) {
  if (this.scope === "global") { this.network = ""; this.serviceID = ""; }
  if (this.scope === "network") { this.serviceID = ""; if (!this.network) return next(new Error("network is required for a network rule")); }
  if (this.scope === "plan") { this.network = ""; if (!this.serviceID) return next(new Error("serviceID is required for a plan rule")); }
  if (this.mode === "percent" && this.value > 100) return next(new Error("percent must be 100 or less"));
  if (this.mode === "flat" && this.value > 5000) return next(new Error("flat markup must be 5000 or less"));
  next();
});

// One rule per target
pricingRuleSchema.index({ scope: 1, network: 1, serviceID: 1 }, { unique: true });

const PricingRule = mongoose.model("PricingRule", pricingRuleSchema);
registerModel("PricingRule", PricingRule);
export default PricingRule;
