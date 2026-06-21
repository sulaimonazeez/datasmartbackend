// middleware/requirePinToken.js
//
// Previously, none of the purchase controllers (airtime/data/cable)
// checked the PIN server-side at all — the PIN modal was purely a
// frontend UI gate. Anyone with a valid JWT could hit
// POST /api/airtime/purchase directly with no PIN whatsoever.
//
// This middleware requires a pinToken issued by verifyController
// (controllers/pinController.js) after a correct PIN was entered. The
// token is single-use (findOneAndDelete — consumed atomically the same
// way the wallet debit is atomic elsewhere in this codebase) and short
// -lived, so it can't be replayed or reused across multiple purchases.

import PinVerificationToken from "../models/PinVerificationToken.js";

export const requirePinToken = async (req, res, next) => {
  try {
    const pinToken = req.body?.pinToken || req.headers["x-pin-token"];

    if (!pinToken) {
      return res.status(403).json({
        status: "error",
        code: "PIN_REQUIRED",
        message: "PIN verification required",
      });
    }

    // Atomic find-and-delete: this is what makes the token single-use.
    // Two requests racing on the same token can't both pass.
    const record = await PinVerificationToken.findOneAndDelete({
      token: pinToken,
      user: req.user.id,
      expiresAt: { $gt: new Date() },
    });

    if (!record) {
      return res.status(403).json({
        status: "error",
        code: "PIN_REQUIRED",
        message: "PIN verification expired or invalid — please re-enter your PIN",
      });
    }

    next();
  } catch (error) {
    console.error("requirePinToken error:", error);
    return res.status(500).json({ status: "error", message: "Server error" });
  }
};
