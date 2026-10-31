import crypto from "crypto";
import Tenant from "../models/Tenant.js";
import ResellerAccount from "../models/ResellerAccount.js";
import ResellerAuditLog from "../models/ResellerAuditLog.js";

export const RESERVED_SLUGS = new Set([
  "www", "api", "admin", "app", "mail", "dashboard", "support", "paystar",
  "static", "cdn", "assets", "docs", "blog", "login", "register", "help", "status",
]);
export const SLUG_RE  = /^[a-z0-9][a-z0-9-]{1,28}[a-z0-9]$/;
const COLOR_RE = /^#[0-9a-fA-F]{6}$/;
const PHONE_RE = /^\+?[0-9]{10,15}$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// TEST DEFAULT: used when TENANT_SETUP_FEE is missing or invalid. Set your real fee here
// or in the TENANT_SETUP_FEE env var (the env var wins when it is a valid number).
const DEFAULT_SETUP_FEE = 100;
export function getSetupFee() {
  const n = Number(process.env.TENANT_SETUP_FEE);
  if (Number.isFinite(n) && n > 0) return Math.round(n * 100) / 100;
  return DEFAULT_SETUP_FEE;
}

async function ensureTenant(resellerId) {
  try {
    return await Tenant.findOneAndUpdate(
      { reseller: resellerId },
      { $setOnInsert: { status: "awaiting_payment" } },
      { new: true, upsert: true, setDefaultsOnInsert: true }
    );
  } catch (err) {
    if (err.code === 11000) return Tenant.findOne({ reseller: resellerId });
    throw err;
  }
}

function publicTenant(t) {
  return {
    status: t.status,
    brandName: t.brandName,
    slug: t.slug || "",
    logoUrl: t.logoUrl,
    primaryColor: t.primaryColor,
    supportWhatsApp: t.supportWhatsApp,
    supportEmail: t.supportEmail,
    setupFeePaid: !!t.setupFee?.paidAt,
    setupFeePaidAt: t.setupFee?.paidAt || null,
  };
}

async function releaseClaim(resellerId, reference) {
  try {
    await Tenant.updateOne(
      { reseller: resellerId, "setupFee.reference": reference },
      { $set: { status: "awaiting_payment", "setupFee.amount": 0, "setupFee.reference": "", "setupFee.paidAt": null } }
    );
  } catch (e) {
    console.error("[TENANT] releaseClaim failed", reference, e.message);
  }
}

// ── GET /api/reseller/tenant ─────────────────────────────────
export const getTenant = async (req, res) => {
  try {
    const tenant = await ensureTenant(req.resellerId);
    return res.status(200).json({
      success: true,
      data: {
        ...publicTenant(tenant),
        setupFee: getSetupFee(),
        walletBalance: req.reseller.walletBalance,
      },
    });
  } catch (err) {
    console.error("[TENANT] getTenant", err.message);
    return res.status(500).json({ success: false, message: "Server error" });
  }
};

// ── POST /api/reseller/tenant/pay ────────────────────────────
// Claim first (status flips atomically, so a double-tap can't charge twice),
// then debit atomically with a balance check. Release the claim if the debit fails.
export const payTenantSetupFee = async (req, res) => {
  const resellerId = req.resellerId;
  let claimRef = null;
  try {
    const fee = getSetupFee();
    if (!fee) {
      return res.status(503).json({ success: false, message: "Setup fee is not configured yet. Please contact support." });
    }
    if (req.reseller.status !== "active") {
      return res.status(403).json({ success: false, message: "Your reseller account must be active before you can pay the setup fee." });
    }

    await ensureTenant(resellerId);

    const reference = `TNT-${crypto.randomBytes(8).toString("hex")}`;
    const claimed = await Tenant.findOneAndUpdate(
      { reseller: resellerId, status: "awaiting_payment" },
      { $set: { status: "details", "setupFee.amount": fee, "setupFee.reference": reference, "setupFee.paidAt": new Date() } },
      { new: true }
    );
    if (!claimed) {
      return res.status(409).json({ success: false, message: "Setup fee already paid or not payable." });
    }
    claimRef = reference;

    const debited = await ResellerAccount.findOneAndUpdate(
      { _id: resellerId, walletBalance: { $gte: fee } },
      { $inc: { walletBalance: -fee } },
      { new: true }
    );
    if (!debited) {
      await releaseClaim(resellerId, reference);
      claimRef = null;
      const fresh = await ResellerAccount.findById(resellerId).select("walletBalance").lean();
      return res.status(402).json({
        success: false,
        message: "Insufficient wallet balance. Fund your wallet and try again.",
        required: fee,
        currentBalance: fresh?.walletBalance ?? 0,
      });
    }
    claimRef = null; // money has moved; from here on never release the claim

    try {
      await ResellerAuditLog.create({
        reseller: resellerId,
        action: "TENANT_SETUP_FEE",
        ipAddress: req.ip || "unknown",
        statusCode: 200,
        outcome: "success",
        requestSummary: {
          amount: fee,
          reference,
          balanceBefore: Math.round((debited.walletBalance + fee) * 100) / 100,
          balanceAfter: debited.walletBalance,
        },
      });
    } catch (e) {
      console.error("[TENANT] audit log failed", reference, e.message);
    }
    console.log(`[TENANT] setup fee ₦${fee} debited from ${debited.businessName} (ref: ${reference})`);

    return res.status(200).json({
      success: true,
      message: "Setup fee paid.",
      data: { ...publicTenant(claimed), walletBalance: debited.walletBalance },
    });
  } catch (err) {
    if (claimRef) await releaseClaim(resellerId, claimRef);
    console.error("[TENANT] payTenantSetupFee", err.message);
    return res.status(500).json({ success: false, message: "Server error" });
  }
};

// ── PUT /api/reseller/tenant/details ─────────────────────────
export const updateTenantDetails = async (req, res) => {
  try {
    const tenant = await Tenant.findOne({ reseller: req.resellerId });
    if (!tenant || tenant.status === "awaiting_payment" || !tenant.setupFee?.paidAt) {
      return res.status(402).json({ success: false, message: "Pay the setup fee first." });
    }
    if (tenant.status === "suspended") {
      return res.status(403).json({ success: false, message: "This brand is suspended. Contact support." });
    }

    const b = req.body || {};
    const errors = [];
    const next = {};

    if (b.brandName !== undefined) {
      const v = String(b.brandName).trim();
      if (v.length < 2 || v.length > 80) errors.push("Brand name must be 2-80 characters.");
      else next.brandName = v;
    }

    if (b.slug !== undefined) {
      const v = String(b.slug).trim().toLowerCase();
      if (!SLUG_RE.test(v)) errors.push("Subdomain must be 3-30 characters: letters, numbers and hyphens, not starting or ending with a hyphen.");
      else if (RESERVED_SLUGS.has(v)) errors.push("That subdomain is reserved.");
      else if (v !== tenant.slug && tenant.status === "live") errors.push("The subdomain can't be changed after your site is live.");
      else next.slug = v;
    }

    if (b.logoUrl !== undefined) {
      const v = String(b.logoUrl).trim();
      if (v === "") next.logoUrl = "";
      else {
        let ok = false;
        try { ok = new URL(v).protocol === "https:" && v.length <= 500; } catch { ok = false; }
        if (!ok) errors.push("Logo must be a valid https link (max 500 characters).");
        else next.logoUrl = v;
      }
    }

    if (b.primaryColor !== undefined) {
      const v = String(b.primaryColor).trim();
      if (!COLOR_RE.test(v)) errors.push("Brand colour must look like #0f766e.");
      else next.primaryColor = v;
    }

    if (b.supportWhatsApp !== undefined) {
      const v = String(b.supportWhatsApp).replace(/[\s-]/g, "");
      if (v !== "" && !PHONE_RE.test(v)) errors.push("Support WhatsApp number is not valid.");
      else next.supportWhatsApp = v;
    }

    if (b.supportEmail !== undefined) {
      const v = String(b.supportEmail).trim().toLowerCase();
      if (v !== "" && !EMAIL_RE.test(v)) errors.push("Support email is not valid.");
      else next.supportEmail = v;
    }

    if (errors.length) {
      return res.status(400).json({ success: false, message: errors.join(" "), errors });
    }
    if (!Object.keys(next).length) {
      return res.status(400).json({ success: false, message: "No changes provided." });
    }

    tenant.set(next);
    if (tenant.status === "details" && tenant.brandName && tenant.slug && (tenant.supportWhatsApp || tenant.supportEmail)) {
      tenant.status = "credentials";
    }
    await tenant.save();

    return res.status(200).json({ success: true, data: publicTenant(tenant) });
  } catch (err) {
    if (err.code === 11000) {
      return res.status(409).json({ success: false, message: "That subdomain is already taken." });
    }
    console.error("[TENANT] updateTenantDetails", err.message);
    return res.status(500).json({ success: false, message: "Server error" });
  }
};
