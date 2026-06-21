// ═══════════════════════════════════════════════════════════
// PayStar — Reseller Application Controller
// POST /api/reseller-application
// ═══════════════════════════════════════════════════════════

import { sendResellerOwnerEmail, sendResellerApplicantEmail } from "../services/emailService.js";

const PLAN_LABELS = {
  starter:    "Starter Portal — ₦5,000/month",
  whitelabel: "White-Label Pro — ₦12,000/month",
  enterprise: "Enterprise API — Custom pricing",
  unsure:     "Not sure yet — needs advice",
};

function validateEmail(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

function validatePhone(phone) {
  return /^(0|\+234)[7-9][01]\d{8}$/.test(phone.replace(/\s/g, ""));
}

function sanitize(str) {
  if (typeof str !== "string") return "";
  return str.trim().replace(/<[^>]*>/g, "").slice(0, 500);
}

export const resellerApplication = async (req, res) => {
  try {
    const { fullname, email, phone, business, domain, plan, experience, message } = req.body;

    const errors = [];
    if (!fullname || fullname.length < 2)  errors.push("Full name is required");
    if (!email    || !validateEmail(email)) errors.push("Valid email is required");
    if (!phone    || !validatePhone(phone)) errors.push("Valid Nigerian phone number required");
    if (!business || business.length < 2)  errors.push("Business name is required");
    if (!plan     || !PLAN_LABELS[plan])    errors.push("Please select a plan");

    if (errors.length) {
      return res.status(400).json({ success: false, errors });
    }

    const data = {
      fullname:     sanitize(fullname),
      email:        sanitize(email).toLowerCase(),
      phone:        sanitize(phone),
      business:     sanitize(business),
      domain:       sanitize(domain || ""),
      plan:         sanitize(plan),
      experience:   sanitize(experience || ""),
      message:      sanitize(message || ""),
      submitted_at: new Date().toISOString(),
    };

    console.log(`[RESELLER APP] ${data.fullname} <${data.email}> — ${data.business}`);

    try {
      const emailJobs = [
        sendResellerOwnerEmail(data)
      ];

      if (process.env.SEND_CONFIRMATION !== "false") {
        emailJobs.push(sendResellerApplicantEmail(data));
      }

      await Promise.all(emailJobs);

      console.log("[EMAIL] Reseller emails sent successfully");
    } catch (err) {
      console.error("[EMAIL ERROR FULL]:", err);
    }

    return res.status(200).json({
      success: true,
      message: "Application received. We'll be in touch within 24 hours.",
    });

  } catch (err) {
    console.error("[RESELLER APP] Error:", err);
    return res.status(500).json({
      success: false,
      message: "Server error. Please try again.",
    });
  }
};