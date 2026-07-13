import User from "../models/UserDb.js";
import bcrypt from "bcryptjs";
import crypto from "crypto";
import { validationResult } from "express-validator";
import Referral from "../models/Referral.js";
import { sendWelcomeEmail } from "../services/email/EmailService.js";

export const userCreate = async (req, res) => {
  const { firstName, lastName, email, phoneNumber, password, ref } = req.body;

  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    return res.status(400).json({ errors: errors.array() });
  }

  try {
    const existingUser = await User.findOne({ email });
    if (existingUser) {
      return res.status(400).json({ message: "User already exists" });
    }

    const hashedPassword = await bcrypt.hash(password, 10);
    const newUser = await User.create({
      firstName, lastName, email, phoneNumber, password: hashedPassword,
    });

    // ── Send welcome email (non-blocking) ──
    sendWelcomeEmail({ to: email, firstName }).catch(err =>
      console.error("Welcome email failed:", err.message)
    );

    // ── Apply referral code if provided ──
    if (ref) {
      try {
        const allUsers = await User.find({}, "_id");
        let referrer = null;

        for (const u of allUsers) {
          const code = crypto
            .createHash("sha256")
            .update(u._id.toString())
            .digest("hex")
            .slice(0, 8)
            .toUpperCase();
          if (code === ref.toUpperCase()) { referrer = u; break; }
        }

        if (referrer && referrer._id.toString() !== newUser._id.toString()) {
          const Balance = (await import("../models/Balance.js")).default;
          const ReferralTransaction = (await import("../models/ReferralTransaction.js")).default;

          await Referral.create({
            referrer: referrer._id,
            referee: newUser._id,
            code: ref,
            status: "pending",
          });

          // Credit referrer N200
          await Balance.findOneAndUpdate(
            { user: referrer._id },
            { $inc: { balance: 200, commission: 200 } },
            { upsert: true }
          );

          // Credit new user N100 welcome bonus
          await Balance.findOneAndUpdate(
            { user: newUser._id },
            { $inc: { balance: 100 } },
            { upsert: true }
          );

          await ReferralTransaction.create({
            referrer: referrer._id,
            referee: newUser._id,
            type: "signup_bonus",
            amount: 200,
            description: "Signup bonus for referring a new user",
          });

          await Referral.findOneAndUpdate(
            { referee: newUser._id },
            { status: "rewarded", signupBonusPaid: true }
          );
        }
      } catch (refErr) {
        console.error("Referral apply failed:", refErr.message);
      }
    }

    res.status(201).json({ message: "User created successfully" });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: err.message });
  }
};
