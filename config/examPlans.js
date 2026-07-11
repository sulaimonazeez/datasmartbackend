// config/examPlans.js
//
// Static exam pin pricing from https://inlomax.com/pricing. Update here if
// Inlomax changes serviceIDs or prices.

export const EXAM_PLANS = [
  { code: "WAEC",   name: "WAEC",   serviceID: 1, amount: 5170 },
  { code: "NECO",   name: "NECO",   serviceID: 2, amount: 2200 },
  { code: "NABTEB", name: "NABTEB", serviceID: 3, amount: 890  },
];

export const getExamPlanByCode = (code) =>
  EXAM_PLANS.find((p) => p.code === String(code || "").toUpperCase());