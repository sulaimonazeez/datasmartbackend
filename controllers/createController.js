import User       from "../models/UserDb.js";
import bcrypt     from "bcryptjs";
import { validationResult } from "express-validator";
import Balance    from "../models/Balance.js";
import { sendWelcomeEmail } from "../services/email/EmailService.js";

// Referral model + ReferralTransaction imported dynamically only when
// a ref code is present, keeping the hot path free of unnecessary imports.

export const userCreate = async (req, res) => {
  const { firstName, lastName, email, phoneNumber, password, ref } = req.body;

  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    return res.status(400).json({ errors: errors.array() });
  }

  try {
    // Check both email and phone for uniqueness before hashing
    const existingUser = await User.findOne({
      $or: [
        { email: email.toLowerCase().trim() },
        { phoneNumber: phoneNumber.trim() },
      ],
    });
    if (existingUser) {
      const field = existingUser.email === email.toLowerCase().trim() ? "email" : "phone number";
      return res.status(400).json({ message: `An account with this ${field} already exists.` });
    }

    const hashedPassword = await bcrypt.hash(password, 10);
    const newUser = await User.create({
      firstName:   firstName.trim(),
      lastName:    lastName.trim(),
      email:       email.toLowerCase().trim(),
      phoneNumber: phoneNumber.trim(),
      password:    hashedPassword,
      signupIp:    req.ip || req.headers["x-forwarded-for"]?.split(",")[0]?.trim() || null,
    });

    // ── Create wallet record immediately so balance reads never return null ──
    await Balance.create({ user: newUser._id, balance: 0, commission: 0 });

    // ── Send welcome email (non-blocking) ──
    sendWelcomeEmail({ to: newUser.email, firstName: newUser.firstName }).catch((err) =>
      console.error("Welcome email failed:", err.message)
    );

    // ── Apply referral code if provided ──────────────────────────────────
    // FIXED: Was doing User.find({}, "_id") — a full collection scan —
    // and then looping over every user to re-derive referral codes in
    // application memory. With 10K+ users this is 10K+ documents loaded
    // per signup. Now uses the indexed referralCode field added to UserDb
    // and backfilled via scripts/backfillReferralCodes.js.
    if (ref && ref.trim()) {
      try {
        const Referral = (await import("../models/Referral.js")).default;
        const ReferralTransaction = (await import("../models/ReferralTransaction.js")).default;

        // O(log n) indexed lookup — replaces the old O(n) scan
        const referrer = await User.findOne({ referralCode: ref.trim().toUpperCase() }).lean();

        if (referrer && referrer._id.toString() !== newUser._id.toString()) {
          // Create referral record (status "pending" until first real transaction)
          // This prevents fake-account farms from farming the signup bonus immediately.
          // The referral bonus is credited by processSuccessfulPurchase() when the
          // referee completes their first real transaction.
          await Referral.create({
            referrer: referrer._id,
            referee:  newUser._id,
            code:     ref.trim().toUpperCase(),
            status:   "pending",
          });

          // Give the new user a ₦100 welcome bonus immediately
          // (only the *referrer* bonus waits — that prevents circular abuse
          // but still gives the new user an incentive to complete a purchase)
          await Balance.findOneAndUpdate(
            { user: newUser._id },
            { $inc: { balance: 100 } },
            { upsert: true }
          );

          await ReferralTransaction.create({
            referrer:    referrer._id,
            referee:     newUser._id,
            type:        "signup_bonus",
            amount:      100,
            description: "Welcome bonus for new user (referee)",
          });
        }
      } catch (refErr) {
        // Referral failure must never block signup
        console.error("Referral apply failed:", refErr.message);
      }
    }

    res.status(201).json({ message: "User created successfully" });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: err.message });
  }
};
