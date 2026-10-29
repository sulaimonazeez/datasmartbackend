import mongoose from "mongoose";
import PricingRule from "../models/PricingRule.js";
import DataPlan from "../models/DataPlan.js";
import Purchase from "../models/PurchaseSchema.js";
import { pickRule, priceWithRule } from "../services/pricingService.js";

const SCOPES = ["global", "network", "plan"];
const MODES = ["flat", "percent"];
const escRe = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const round2 = (n) => Math.round(n * 100) / 100;
const fail500 = (res, tag, err) => {
  console.error("[PRICING]", tag, err.message);
  return res.status(500).json({ success: false, message: "Server error" });
};

function cleanRule(b) {
  const scope = String(b.scope || "");
  const r = {
    scope,
    network: String(b.network || "").trim().toUpperCase(),
    serviceID: String(b.serviceID || "").trim(),
    mode: String(b.mode || ""),
    value: Number(b.value),
    active: b.active !== false,
    note: String(b.note || "").slice(0, 200),
  };
  if (scope === "global") { r.network = ""; r.serviceID = ""; }
  if (scope === "network") r.serviceID = "";
  if (scope === "plan") r.network = "";
  return r;
}

// GET /api/admin/pricing/rules
export const listRules = async (req, res) => {
  try {
    const rules = await PricingRule.find().sort({ scope: 1, network: 1, serviceID: 1 }).lean();
    return res.status(200).json({ success: true, data: rules });
  } catch (err) { return fail500(res, "listRules", err); }
};

// PUT /api/admin/pricing/rules  body: { scope, network?, serviceID?, mode, value }
export const saveRule = async (req, res) => {
  try {
    const d = cleanRule(req.body || {});
    if (!SCOPES.includes(d.scope)) return res.status(400).json({ success: false, message: "Invalid scope" });
    if (!MODES.includes(d.mode)) return res.status(400).json({ success: false, message: "Invalid mode" });
    if (!Number.isFinite(d.value) || d.value < 0) {
      return res.status(400).json({ success: false, message: "Value must be a number, 0 or more" });
    }
    if (d.scope === "plan" && !(await DataPlan.exists({ serviceID: d.serviceID }))) {
      return res.status(400).json({ success: false, message: "Unknown plan" });
    }

    let doc = await PricingRule.findOne({ scope: d.scope, network: d.network, serviceID: d.serviceID });
    if (doc) doc.set(d); else doc = new PricingRule(d);
    await doc.save();
    console.log(`[PRICING] rule ${d.scope} ${d.network || d.serviceID || "all"} = ${d.mode} ${d.value} by admin ${req.user?.id}`);
    return res.status(200).json({ success: true, data: doc });
  } catch (err) {
    if (err.name === "ValidationError" || /required|must be/.test(err.message)) {
      return res.status(400).json({ success: false, message: err.message });
    }
    if (err.code === 11000) return res.status(409).json({ success: false, message: "That rule already exists, try again" });
    return fail500(res, "saveRule", err);
  }
};

// DELETE /api/admin/pricing/rules/:id
export const deleteRule = async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ success: false, message: "Invalid id" });
    const gone = await PricingRule.findByIdAndDelete(req.params.id);
    if (!gone) return res.status(404).json({ success: false, message: "Rule not found" });
    console.log(`[PRICING] rule ${gone.scope} ${gone.network || gone.serviceID || "all"} removed by admin ${req.user?.id}`);
    return res.status(200).json({ success: true });
  } catch (err) { return fail500(res, "deleteRule", err); }
};

// GET /api/admin/pricing/plans?network=MTN  -> cost, price and profit per plan
export const listPlans = async (req, res) => {
  try {
    const network = String(req.query.network || "").trim();
    const query = network ? { network: new RegExp(`^${escRe(network)}$`, "i") } : {};
    const [plans, rules, networks] = await Promise.all([
      DataPlan.find(query).select("network serviceID dataPlan amount dataType validity").sort({ network: 1, amount: 1 }).lean(),
      PricingRule.find({ active: true }).lean(),
      DataPlan.distinct("network"),
    ]);
    const data = plans.map((p) => {
      const rule = pickRule(p, rules);
      const price = priceWithRule(p.amount, rule);
      return {
        serviceID: p.serviceID,
        network: p.network,
        dataPlan: p.dataPlan,
        dataType: p.dataType || "",
        validity: p.validity || "",
        cost: p.amount,
        price,
        profit: round2(price - p.amount),
        rule: rule ? { scope: rule.scope, mode: rule.mode, value: rule.value } : null,
      };
    });
    return res.status(200).json({ success: true, data, networks: networks.filter(Boolean).sort() });
  } catch (err) { return fail500(res, "listPlans", err); }
};

// GET /api/admin/pricing/profit?days=30
export const profitReport = async (req, res) => {
  try {
    const days = Math.min(Math.max(parseInt(req.query.days, 10) || 30, 1), 365);
    const since = new Date(Date.now() - days * 86400000);
    const match = { serviceType: "data", status: "success", createdAt: { $gte: since }, profit: { $ne: null } };
    const [totalsRow] = await Purchase.aggregate([
      { $match: match },
      { $group: { _id: null, profit: { $sum: "$profit" }, revenue: { $sum: "$amount" }, count: { $sum: 1 } } },
    ]);
    const daily = await Purchase.aggregate([
      { $match: match },
      { $group: {
          _id: { $dateToString: { format: "%Y-%m-%d", date: "$createdAt", timezone: "Africa/Lagos" } },
          profit: { $sum: "$profit" }, count: { $sum: 1 },
      } },
      { $sort: { _id: 1 } },
    ]);
    return res.status(200).json({
      success: true,
      data: {
        days,
        totals: { profit: round2(totalsRow?.profit || 0), revenue: round2(totalsRow?.revenue || 0), count: totalsRow?.count || 0 },
        daily: daily.map((d) => ({ date: d._id, profit: round2(d.profit), count: d.count })),
      },
    });
  } catch (err) { return fail500(res, "profitReport", err); }
};
