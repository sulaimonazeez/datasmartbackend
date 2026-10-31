import crypto from "crypto";
import bcrypt from "bcryptjs";
import ResellerAccount from "../models/ResellerAccount.js";
import ResellerApiKey from "../models/ResellerApiKey.js";
import ResellerAuditLog from "../models/ResellerAuditLog.js";
import Tenant from "../models/Tenant.js";
import TenantSignup from "../models/TenantSignup.js";
import { generateKeyPair, hashValue, getKeyPrefix } from "../services/resellerKeyService.js";
import { initializeCheckout, verifyPayment } from "../services/payvesselCheckout.js";
import { getSetupFee, RESERVED_SLUGS, SLUG_RE } from "./tenantController.js";

const isValidEmail = (e) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e);
const isValidPhone = (p) => /^(0|\+234)[7-9][01]\d{8}$/.test(String(p).replace(/\s/g, ""));

// Where the buyer returns after paying. Only our own sites are accepted, so this can't become an open redirect.
const DEFAULT_FRONTEND = (process.env.FRONTEND_URL || "https://paystar.com.ng").replace(/\/+$/, "");
const ORIGIN_OK = [
  /^https:\/\/(www\.)?paystar\.com\.ng$/,
  /^https:\/\/sulaimonazeez-paystarng[a-z0-9-]*-sulaimonazeezs-projects\.vercel\.app$/,
];
const frontendOrigin = (req) => {
  const o = req.get("origin") || "";
  return ORIGIN_OK.some((re) => re.test(o)) ? o : DEFAULT_FRONTEND;
};

const errText = (d) => {
  if (!d) return "No response from PayVessel";
  if (typeof d === "string") return d.slice(0, 200);
  const m = d.message || d.detail || d.error || d;
  return (typeof m === "string" ? m : JSON.stringify(m)).slice(0, 200);
};

function slugify(name) {
  let s = String(name || "")
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 24)
    .replace(/-+$/g, "");
  if (s.length < 3) s = ("site-" + s).replace(/-+$/g, "");
  if (!SLUG_RE.test(s) || RESERVED_SLUGS.has(s)) s = "shop-" + crypto.randomBytes(3).toString("hex");
  return s;
}

async function pickSlug(name, attempt = 0) {
  const base = slugify(name);
  const candidate = attempt === 0 ? base : `${base}-${crypto.randomBytes(2).toString("hex")}`;
  const fine = SLUG_RE.test(candidate) && !RESERVED_SLUGS.has(candidate) && !(await Tenant.exists({ slug: candidate }));
  return fine ? candidate : `shop-${crypto.randomBytes(4).toString("hex")}`;
}

// GET /api/tenant-signup/price
export const getSignupPrice = (req, res) =>
  res.status(200).json({ success: true, data: { amount: getSetupFee() } });

// POST /api/tenant-signup/start
export const startTenantSignup = async (req, res) => {
  try {
    const b = req.body || {};
    const bn = String(b.businessName || "").trim();
    const on = String(b.ownerName || "").trim();
    const em = String(b.email || "").toLowerCase().trim();
    const ph = String(b.phone || "").trim();
    const pw = String(b.password || "");

    const errors = [];
    if (bn.length < 2 || bn.length > 120) errors.push("Business name must be 2-120 characters");
    if (on.length < 2 || on.length > 100) errors.push("Your name is required");
    if (!isValidEmail(em)) errors.push("A valid email is required");
    if (!isValidPhone(ph)) errors.push("A valid Nigerian phone number is required (e.g. 08012345678)");
    if (pw.length < 8 || pw.length > 100) errors.push("Password must be 8-100 characters");
    if (errors.length) return res.status(400).json({ success: false, message: errors[0], errors });

    const fee = getSetupFee();
    if (!fee) return res.status(503).json({ success: false, message: "Setup is not available right now. Please contact support." });

    if (await ResellerAccount.exists({ email: em })) {
      return res.status(409).json({ success: false, message: "An account with this email already exists. Please log in instead." });
    }
    const recent = await TenantSignup.countDocuments({ email: em, createdAt: { $gte: new Date(Date.now() - 3600000) } });
    if (recent >= 5) return res.status(429).json({ success: false, message: "Too many attempts for this email. Please try again later." });

    const passwordHash = await bcrypt.hash(pw, 12);
    const reference = "TSU-" + crypto.randomBytes(10).toString("hex");
    const signup = await TenantSignup.create({
      reference, businessName: bn, ownerName: on, email: em, phone: ph, passwordHash, amount: fee,
    });

    const init = await initializeCheckout({
      amount: fee,
      reference,
      name: on,
      email: em,
      phone: ph,
      redirectUrl: `${frontendOrigin(req)}/start/verify?ref=${reference}`,
    });
    if (init.failed) {
      await TenantSignup.updateOne({ _id: signup._id }, { $set: { status: "failed", note: "checkout could not be created" } });
      return res.status(502).json({
        success: false,
        message: "Could not start the payment right now. Please try again shortly.",
        payvessel_status: init.httpStatus,
        payvessel_error: errText(init.detail),
      });
    }

    await TenantSignup.updateOne({ _id: signup._id }, { $set: { providerRef: init.providerRef, checkoutUrl: init.checkoutUrl } });
    return res.status(201).json({ success: true, data: { reference, checkoutUrl: init.checkoutUrl, amount: fee } });
  } catch (err) {
    console.error("[TENANT SIGNUP] start", err.message);
    return res.status(500).json({ success: false, message: "Server error" });
  }
};

async function checkPayment(s) {
  const refs = [...new Set([s.providerRef, s.reference].filter(Boolean))];
  let last = null;
  for (const r of refs) {
    const v = await verifyPayment(r);
    if (!v.failed) return v;
    last = v;
    if (v.httpStatus !== 404) break;
  }
  return last;
}

async function fulfilledView(s) {
  const t = s.reseller ? await Tenant.findOne({ reseller: s.reseller }).select("slug brandName").lean() : null;
  return { success: true, status: "fulfilled", email: s.email, brandName: t?.brandName || s.businessName, slug: t?.slug || "" };
}

// Creates everything, step by step, so a half-finished attempt can safely run again.
async function fulfil(s) {
  let resellerId = s.reseller;

  if (!resellerId) {
    if (await ResellerAccount.exists({ email: s.email })) {
      await TenantSignup.updateOne({ _id: s._id }, { $set: { status: "needs_review", note: "email was registered as a reseller while the payment was pending" } });
      return { status: "needs_review" };
    }
    let account;
    try {
      // The model hashes whatever it is given, so create with a throw-away password
      // and put the buyer's real hash in right after.
      account = await ResellerAccount.create({
        businessName: s.businessName,
        ownerName: s.ownerName,
        email: s.email,
        phone: s.phone,
        password: crypto.randomBytes(24).toString("hex"),
        status: "active",
        approvedAt: new Date(),
      });
    } catch (err) {
      if (err.code === 11000) {
        await TenantSignup.updateOne({ _id: s._id }, { $set: { status: "needs_review", note: "email already registered (duplicate key)" } });
        return { status: "needs_review" };
      }
      throw err;
    }
    resellerId = account._id;
    await TenantSignup.updateOne({ _id: s._id }, { $set: { reseller: resellerId } });
  }

  await ResellerAccount.updateOne({ _id: resellerId }, { $set: { password: s.passwordHash } });

  // API key pair, same as a normal registration
  if (!(await ResellerApiKey.exists({ reseller: resellerId }))) {
    const { rawKey, rawSecret } = generateKeyPair();
    await ResellerApiKey.create([{
      reseller: resellerId,
      keyHash: hashValue(rawKey),
      secretHash: hashValue(rawSecret),
      keyPrefix: getKeyPrefix(rawKey),
      isActive: true,
    }]);
  }

  // Tenant record with the brand pre-filled so the branded page works straight away
  let tenant = await Tenant.findOne({ reseller: resellerId });
  for (let i = 0; i < 6 && !tenant; i++) {
    const slug = await pickSlug(s.businessName, i);
    try {
      tenant = await Tenant.create({
        reseller: resellerId,
        status: "credentials",
        setupFee: { amount: s.amount, reference: s.reference, paidAt: s.paidAt || new Date() },
        brandName: s.businessName.slice(0, 80),
        slug,
        // Support contacts stay empty until the tenant adds them. The public brand page shows them,
        // and the signup email and phone are private.
      });
    } catch (err) {
      if (err.code !== 11000) throw err;
      tenant = await Tenant.findOne({ reseller: resellerId }); // lost a race, or the subdomain was taken: retry
    }
  }
  if (!tenant) throw new Error("could not allocate a subdomain");

  try {
    await ResellerAuditLog.create({
      reseller: resellerId,
      action: "TENANT_SETUP_FEE_CHECKOUT",
      ipAddress: "system",
      statusCode: 200,
      outcome: "success",
      requestSummary: { amount: s.amount, reference: s.reference },
    });
  } catch (e) {
    console.error("[TENANT SIGNUP] audit log failed", s.reference, e.message);
  }

  await TenantSignup.updateOne({ _id: s._id }, { $set: { status: "fulfilled", lockUntil: null, note: "" } });
  return { status: "fulfilled" };
}

// POST /api/tenant-signup/verify   body: { reference }
export const verifyTenantSignup = async (req, res) => {
  try {
    const reference = String(req.body?.reference || "").trim();
    if (!/^TSU-[a-f0-9]{20}$/.test(reference)) {
      return res.status(400).json({ success: false, message: "Invalid payment reference" });
    }
    let s = await TenantSignup.findOne({ reference }).select("+passwordHash");
    if (!s) return res.status(404).json({ success: false, message: "Payment reference not found" });

    if (s.status === "fulfilled") return res.status(200).json(await fulfilledView(s));
    if (s.status === "failed") {
      return res.status(200).json({ success: true, status: "failed", message: "The payment did not go through. You can start again." });
    }
    if (s.status === "needs_review") {
      return res.status(200).json({ success: true, status: "needs_review", reference: s.reference });
    }

    if (s.status === "pending") {
      const v = await checkPayment(s);
      const waiting = { success: true, status: "pending", checkoutUrl: s.checkoutUrl };
      if (!v || v.failed || v.status === "pending") return res.status(200).json(waiting);

      if (v.status === "failed") {
        await TenantSignup.updateOne({ _id: s._id, status: "pending" }, { $set: { status: "failed", note: "payment failed or was cancelled" } });
        return res.status(200).json({ success: true, status: "failed", message: "The payment did not go through. You can start again." });
      }

      // Paid: confirm it is the right payment before creating anything
      const amountOk = v.amount === s.amount || v.amount === Math.round(s.amount * 100);
      const currencyOk = !v.currency || v.currency === "NGN";
      const refOk = !v.ref || v.ref === s.providerRef || v.ref === s.reference;
      if (!amountOk || !currencyOk || !refOk) {
        console.error(`[TENANT SIGNUP] mismatch ref=${s.reference} amount=${v.amount} currency=${v.currency || "?"} ref=${v.ref || "?"}`);
        await TenantSignup.updateOne(
          { _id: s._id, status: "pending" },
          { $set: { status: "needs_review", note: `verified payment did not match (amount ${v.amount}, currency ${v.currency || "?"})` } }
        );
        return res.status(200).json({ success: true, status: "needs_review", reference: s.reference });
      }

      await TenantSignup.updateOne({ _id: s._id, status: "pending" }, { $set: { status: "paid", paidAt: new Date() } });
      s = await TenantSignup.findById(s._id).select("+passwordHash");
    }

    if (s.status === "paid") {
      const now = new Date();
      const locked = await TenantSignup.findOneAndUpdate(
        { _id: s._id, status: "paid", $or: [{ lockUntil: null }, { lockUntil: { $lt: now } }] },
        { $set: { lockUntil: new Date(now.getTime() + 60000) } },
        { new: true }
      ).select("+passwordHash");
      if (!locked) return res.status(200).json({ success: true, status: "processing" });

      try {
        const out = await fulfil(locked);
        if (out.status === "needs_review") {
          return res.status(200).json({ success: true, status: "needs_review", reference: s.reference });
        }
        return res.status(200).json(await fulfilledView(await TenantSignup.findById(s._id)));
      } catch (err) {
        console.error(`[TENANT SIGNUP] fulfil failed ref=${s.reference}:`, err.message);
        await TenantSignup.updateOne({ _id: s._id }, { $set: { note: String(err.message).slice(0, 200) } });
        return res.status(200).json({ success: true, status: "processing", message: "Payment confirmed. Finishing your setup." });
      }
    }

    return res.status(200).json({ success: true, status: "processing" });
  } catch (err) {
    console.error("[TENANT SIGNUP] verify", err.message);
    return res.status(500).json({ success: false, message: "Server error" });
  }
};

// POST /api/tenant-signup/admin/mark-paid   body: { reference, note }   (admin only)
// For payments an admin has confirmed by hand (for example while testing, or when PayVessel shows
// the money but verification cannot see it). Call /verify afterwards to create the account.
export const markPaidByAdmin = async (req, res) => {
  try {
    const reference = String(req.body?.reference || "").trim();
    if (!/^TSU-[a-f0-9]{20}$/.test(reference)) {
      return res.status(400).json({ success: false, message: "Invalid payment reference" });
    }
    const note = String(req.body?.note || "").trim().slice(0, 150);
    const s = await TenantSignup.findOneAndUpdate(
      { reference, status: { $in: ["pending", "needs_review"] } },
      {
        $set: {
          status: "paid",
          paidAt: new Date(),
          confirmedBy: String(req.user?.id || "admin"),
          note: note ? "manual: " + note : "manual confirmation",
        },
      },
      { new: true }
    );
    if (!s) return res.status(404).json({ success: false, message: "No pending or needs-review signup with that reference" });
    console.log(`[TENANT SIGNUP] ${reference} confirmed by admin ${req.user?.id}`);
    return res.status(200).json({ success: true, status: "paid", message: "Marked as paid. Call /verify to create the account." });
  } catch (err) {
    console.error("[TENANT SIGNUP] markPaidByAdmin", err.message);
    return res.status(500).json({ success: false, message: "Server error" });
  }
};
