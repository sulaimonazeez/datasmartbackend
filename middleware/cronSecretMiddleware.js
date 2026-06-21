// middleware/cronSecretMiddleware.js
//
// The existing /api/cron/auto-purchase route has no auth at all — fine
// for a route that just retries due auto-purchases, but the new
// notification cron routes can trigger mass email sends, so they get a
// shared-secret check. This does NOT touch the existing cron route.
//
// Vercel automatically provisions a CRON_SECRET env var and sends it as
// `Authorization: Bearer <CRON_SECRET>` when it invokes a cron job
// defined in vercel.json — this middleware accepts that same header,
// so it also works unchanged if you trigger the endpoint from an
// external scheduler (cron-job.org, GitHub Actions, etc.) instead.

export const verifyCronSecret = (req, res, next) => {
  const expected = process.env.CRON_SECRET;
  if (!expected) {
    console.error("[CRON] CRON_SECRET is not set — refusing to run notification cron jobs.");
    return res.status(500).json({ message: "Server misconfigured: CRON_SECRET not set." });
  }

  const header = req.headers["authorization"];
  const provided = header?.startsWith("Bearer ") ? header.slice(7) : req.query.secret;

  if (provided !== expected) {
    return res.status(401).json({ message: "Unauthorized" });
  }
  next();
};
