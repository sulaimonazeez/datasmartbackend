// controllers/realtimeController.js
//
// GET /api/realtime/token
//
// Sits behind the existing authMiddleware (req.user is already verified
// PayStar JWT payload by the time this runs). Mints a short-lived,
// Supabase-compatible JWT whose `sub` claim is the PayStar user's own
// id — this is the ONLY thing that lets the Postgres RLS policy
// (`realtime.topic() = 'user:' || auth.jwt()->>'sub'`) authorize the
// browser to join `user:<their-own-id>` and nothing else.
//
// This does NOT replace PayStar auth. It is a one-way bridge: PayStar
// JWT in, Supabase Realtime JWT out. The Supabase token carries no
// PayStar session capability — it can only be used to open a Realtime
// socket and subscribe to the caller's own channel.

import jwt from "jsonwebtoken";

const SUPABASE_JWT_SECRET = process.env.SUPABASE_JWT_SECRET || "";
const TOKEN_TTL_SECONDS = 60 * 60; // 1 hour

// Retail users: sits behind middleware/authMiddleware.js's `verifyToken`,
// which decodes the PayStar login JWT and sets req.user to that payload
// directly — i.e. req.user.id (NOT req.user._id — the payload signed in
// loginController.js uses `id`), req.user.email, etc.
export const getRealtimeToken = async (req, res) => {
  try {
    if (!SUPABASE_JWT_SECRET) {
      return res.status(503).json({ message: "Realtime not configured" });
    }

    const userId = req.user?.id;
    if (!userId) {
      return res.status(401).json({ message: "Unauthorized" });
    }

    const subject = String(userId);

    const token = jwt.sign(
      { sub: subject, role: "authenticated" },
      SUPABASE_JWT_SECRET,
      { expiresIn: TOKEN_TTL_SECONDS }
    );

    return res.status(200).json({
      token,
      expiresIn: TOKEN_TTL_SECONDS,
      channel: `user:${subject}`,
    });
  } catch (error) {
    console.error("[REALTIME] token_mint_failed", error?.message);
    return res.status(500).json({ message: "Internal Server Error" });
  }
};

// Resellers authenticate through a completely separate mechanism
// (resellerAuthController.js signs { resellerId, type: "reseller" }, and
// middleware/resellerJwtMiddleware.js sets req.resellerId directly — not
// req.user). Separate endpoint, separate middleware.
export const getResellerRealtimeToken = async (req, res) => {
  try {
    if (!SUPABASE_JWT_SECRET) {
      return res.status(503).json({ message: "Realtime not configured" });
    }

    const resellerId = req.resellerId;
    if (!resellerId) {
      return res.status(401).json({ message: "Unauthorized" });
    }

    const subject = String(resellerId);

    const token = jwt.sign(
      { sub: subject, role: "authenticated" },
      SUPABASE_JWT_SECRET,
      { expiresIn: TOKEN_TTL_SECONDS }
    );

    return res.status(200).json({
      token,
      expiresIn: TOKEN_TTL_SECONDS,
      channel: `reseller:${subject}`,
    });
  } catch (error) {
    console.error("[REALTIME] reseller_token_mint_failed", error?.message);
    return res.status(500).json({ message: "Internal Server Error" });
  }
};
