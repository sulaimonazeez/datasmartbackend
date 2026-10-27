import Tenant from "../models/Tenant.js";

// Main site lives on this domain; brands live on <slug>.<ROOT> or on their own custom domain.
const ROOT = (process.env.TENANT_ROOT_DOMAIN || "paystar.com.ng").toLowerCase();
const HOST_RE = /^[a-z0-9]([a-z0-9.-]{0,251}[a-z0-9])?$/;
const BLOCKED_LABELS = new Set(["www", "api", "admin", "app", "mail"]);
const SERVICES = ["data", "airtime", "cable", "electricity"]; // later: per-tenant toggles

// GET /api/tenant/public?host=<hostname>
// Public + cacheable. Returns branding only, never ids, keys or wallet data.
export const getPublicTenant = async (req, res) => {
  try {
    const host = String(req.query.host || "").trim().toLowerCase().split(":")[0];
    if (!host || host.length > 253 || !HOST_RE.test(host)) {
      return res.status(400).json({ success: false, message: "Invalid host" });
    }

    let filter;
    if (host === ROOT || host === `www.${ROOT}`) {
      return res.status(404).json({ success: false, message: "Not a brand host" });
    } else if (host.endsWith(`.${ROOT}`)) {
      const label = host.slice(0, -(ROOT.length + 1));
      if (!label || label.includes(".") || BLOCKED_LABELS.has(label)) {
        return res.status(404).json({ success: false, message: "Brand not found" });
      }
      filter = { slug: label };
    } else {
      filter = { customDomain: host };
    }
    filter.status = { $in: ["credentials", "live"] };

    const t = await Tenant.findOne(filter)
      .select("brandName slug logoUrl primaryColor supportWhatsApp supportEmail status")
      .lean();
    if (!t) return res.status(404).json({ success: false, message: "Brand not found" });

    res.set("Cache-Control", "public, max-age=60, s-maxage=60, stale-while-revalidate=300");
    return res.status(200).json({
      success: true,
      data: {
        brandName: t.brandName,
        slug: t.slug,
        logoUrl: t.logoUrl,
        primaryColor: t.primaryColor,
        supportWhatsApp: t.supportWhatsApp,
        supportEmail: t.supportEmail,
        live: t.status === "live",
        services: SERVICES,
      },
    });
  } catch (err) {
    console.error("[TENANT PUBLIC]", err.message);
    return res.status(500).json({ success: false, message: "Server error" });
  }
};
