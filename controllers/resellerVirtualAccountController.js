import ResellerAccount from "../models/ResellerAccount.js";
import { createStaticVirtualAccount, DEFAULT_BANK_CODE } from "../services/payvesselVirtualAccount.js";

const publicVA = (v) => ({ accountNumber: v.accountNumber, accountName: v.accountName, bankName: v.bankName });

function errorText(detail) {
  if (!detail) return "No response from PayVessel";
  if (typeof detail === "string") return detail.slice(0, 300);
  const msg = detail.message || detail.error || detail.errors || detail;
  return (typeof msg === "string" ? msg : JSON.stringify(msg)).slice(0, 300);
}

// POST /api/reseller/dash/virtual-account  (JWT)
export const generateMyVirtualAccount = async (req, res) => {
  try {
    const r = req.reseller;
    if (r.virtualAccount?.accountNumber) {
      return res.status(200).json({ success: true, already: true, data: publicVA(r.virtualAccount) });
    }
    if (["suspended", "blocked"].includes(r.status)) {
      return res.status(403).json({ success: false, message: "Your account can't generate a virtual account right now." });
    }

    const nin = String(req.body?.nin ?? "").trim();
    if (nin && !/^\d{11}$/.test(nin)) {
      return res.status(400).json({ success: false, message: "NIN must be exactly 11 digits." });
    }

    const result = await createStaticVirtualAccount({
      email: r.email, name: r.ownerName, phoneNumber: r.phone, timeoutMs: 8000,
      nin: nin || undefined, bankCode: nin ? "999991" : undefined,
    });
    if (result.failed) {
      return res.status(502).json({
        success: false,
        message: "Could not create your virtual account right now. Please try again shortly.",
        payvessel_status: result.httpStatus,
        payvessel_error: errorText(result.detail),
      });
    }

    const acct = result.data.banks[0];
    const va = {
      accountNumber: String(acct.accountNumber),
      accountName:   acct.accountName || r.ownerName,
      bankName:      acct.bankName || "",
      bankCode:      acct.bankCode || (nin ? "999991" : DEFAULT_BANK_CODE),
      reference:     acct.trackingReference || "",
      createdAt:     new Date(),
    };

    // Only write if there is still no account (a concurrent call may have won)
    const saved = await ResellerAccount.findOneAndUpdate(
      { _id: r._id, $or: [{ virtualAccount: null }, { "virtualAccount.accountNumber": { $in: [null, ""] } }] },
      { $set: { virtualAccount: va } },
      { new: true }
    );
    if (!saved) {
      const current = await ResellerAccount.findById(r._id).select("virtualAccount").lean();
      return res.status(200).json({ success: true, already: true, data: publicVA(current?.virtualAccount || va) });
    }
    console.log(`[VA] Created virtual account for reseller ${r._id}`);
    return res.status(201).json({ success: true, data: publicVA(va) });
  } catch (err) {
    console.error("[VA] generateMyVirtualAccount", err.message);
    return res.status(500).json({ success: false, message: "Server error" });
  }
};
