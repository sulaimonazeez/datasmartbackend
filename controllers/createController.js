import User       from "../models/UserDb.js";
import bcrypt     from "bcryptjs";
import { validationResult } from "express-validator";
import Balance    from "../models/Balance.js";
import { sendWelcomeEmail } from "../services/email/EmailService.js";

// Referral model + ReferralTransaction imported dynamically only when
// a ref code is present, keeping the hot path free of unnecessary imports.

export const userCreate = async (req, res) => {
  const { firstName, lastName, email, phoneNumber, password, ref, turnstileToken } = req.body;
  const send = res.json.bind(res); res.json = (b) => { if (res.statusCode >= 400) console.warn("[SIGNUP]", res.statusCode, b.message || b.errors?.map((e) => `${e.path}: ${e.msg}`)); return send(b); };
  const send = res.json.bind(res); res.json = (b) => { if (res.statusCode >= 400) console.warn("[SIGNUP]", res.statusCode, b.message || b.errors?.map((e) => `${e.path}: ${e.msg}`)); return send(b); };

  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    return res.status(400).json({ errors: errors.array() });
  }

  // ── Verify Cloudflare Turnstile token server-side ──
  // A widget with no server-side check is decorative — this is the part
  // that actually stops scripted signups, since a bot can't produce a
  // token Cloudflare will accept without solving the real challenge.
  if (process.env.TURNSTILE_SECRET_KEY) {
    if (!turnstileToken) {
      return res.status(400).json({ message: "Please complete the verification challenge." });
    }
    try {
      const verifyRes = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          secret: process.env.TURNSTILE_SECRET_KEY,
          response: turnstileToken,
          remoteip: req.ip || req.headers["x-forwarded-for"]?.split(",")[0]?.trim() || "",
        }),
      });
      const verifyData = await verifyRes.json();
      if (!verifyData.success) {
        console.warn("[TURNSTILE] Verification failed:", verifyData["error-codes"]);
        return res.status(400).json({ message: "Verification failed. Please try again.", debugErrorCodes: verifyData["error-codes"] });
      }
    } catch (err) {
      console.error("[TURNSTILE] Verify request failed:", err.message);
      // Fail closed here — unlike the balance-check pre-flight, a broken
      // CAPTCHA verify service is exactly the scenario an attacker would
      // exploit, so we do NOT let signups through if we can't confirm it.
      return res.status(503).json({ message: "Verification service unavailable. Please try again shortly." });
    }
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

          // SECURITY FIX: no longer crediting ₦100 to the referee at signup.
          // That instant, deposit-free credit was being farmed by scripted
          // fake signups (test.com accounts) — sign up, get free ₦100,
          // spend it, repeat. The referee bonus now must be triggered from
          // wherever a real, confirmed deposit lands for this user, same as
          // the referrer commission already correctly waits for
          // processSuccessfulPurchase(). Referral record stays "pending"
          // until that happens.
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
