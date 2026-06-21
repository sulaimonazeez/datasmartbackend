import bcrypt from "bcryptjs";
import crypto from "crypto";
import pinSchemas from "../models/PinModel.js";
import PinVerificationToken from "../models/PinVerificationToken.js";

// How long a successful PIN verification stays usable to authorize a
// purchase. Long enough to cover the request that immediately follows
// verification, short enough to limit the window if a token ever leaked
// (e.g. logged, or visible in a browser devtools network tab).
const PIN_TOKEN_TTL_MS = 90 * 1000;

export const verifyController = async (req, res) => {
  try {
    const { pin } = req.body;
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Pragma", "no-cache");
    res.setHeader("Expires", "0");

    if (!pin) {
      return res.status(400).json({ valid: false, message: "PIN required" });
    }

    const record = await pinSchemas.findOne({ user: req.user.id });
    if (!record) {
      // No PIN set up yet. Previously this auto-created a record with the
      // plaintext default "1234" and reported it as valid — fail closed
      // instead; the frontend's pin/status check should route the user to
      // set-up before this is ever reached in practice.
      return res.status(200).json({ valid: false, message: "PIN not set up" });
    }

    const match = await bcrypt.compare(String(pin), record.pinHash);
    if (!match) {
      return res.status(200).json({ valid: false });
    }

    const token = crypto.randomBytes(32).toString("hex");
    await PinVerificationToken.create({
      user: req.user.id,
      token,
      expiresAt: new Date(Date.now() + PIN_TOKEN_TTL_MS),
    });

    // Never return the PIN itself — only a one-time token the purchase
    // endpoint can redeem to prove PIN verification actually happened.
    return res.status(200).json({ valid: true, pinToken: token });
  } catch (error) {
    console.log(error);
    return res.status(500).json({ valid: false, message: "Error Occured" });
  }
};
