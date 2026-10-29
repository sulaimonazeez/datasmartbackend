// What a customer pays = provider cost (DataPlan.amount, kept fresh by the sync cron)
// + the admin-set margin rule. Rules live in their own collection, so a sync can't touch them.
import PricingRule from "../models/PricingRule.js";

const norm = (s) => String(s || "").trim().toUpperCase();

export function priceWithRule(cost, rule) {
  const c = Number(cost);
  if (!Number.isFinite(c) || c < 0) return c;
  if (!rule || rule.active === false) return c;
  let price = c;
  if (rule.mode === "flat") price = c + Number(rule.value || 0);
  else if (rule.mode === "percent") price = c * (1 + Number(rule.value || 0) / 100);
  else return c;
  price = Math.ceil(price - 1e-6); // round up to whole naira (epsilon avoids float noise)
  return Math.max(price, c);       // never sell below cost
}

// Most specific rule wins: plan > network > global
export function pickRule(plan, rules) {
  const net = norm(plan.network);
  const sid = String(plan.serviceID || "");
  return (
    rules.find((r) => r.scope === "plan" && r.serviceID === sid) ||
    rules.find((r) => r.scope === "network" && norm(r.network) === net) ||
    rules.find((r) => r.scope === "global") ||
    null
  );
}

export const loadRules = () => PricingRule.find({ active: true }).lean();

export async function getSellingPrice(plan, rules) {
  const list = rules || (await loadRules());
  return priceWithRule(plan.amount, pickRule(plan, list));
}

// Plans (plain objects) with amount replaced by the selling price
export async function applyPricing(plans) {
  const rules = await loadRules();
  if (!rules.length) return plans;
  return plans.map((p) => ({ ...p, amount: priceWithRule(p.amount, pickRule(p, rules)) }));
}
