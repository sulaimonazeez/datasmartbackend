import express from "express";
import { userCreate } from "../controllers/createController.js";
import { userLogin }  from "../controllers/loginController.js";
import { body }       from "express-validator";
import rateLimit, { ipKeyGenerator } from "express-rate-limit";

const myRoute = express.Router();

// ── Auth rate limiter ─────────────────────────────────────────
// Tighter limit specifically for login and signup — brute-force
// and account-farm prevention. Uses in-memory store (same caveat
// as resellerRateLimiter: on Vercel serverless each warm instance
// has its own counter — upgrade to Upstash Redis for hard limits).
const authRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 10,                   // 10 attempts per IP per 15 min
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => ipKeyGenerator(req),
  handler: (req, res) => {
    return res.status(429).json({
      message: "Too many attempts. Please wait 15 minutes and try again.",
      code: "RATE_LIMITED",
    });
  },
});

// ── Signup ───────────────────────────────────────────────────
myRoute.post(
  "/create",
  authRateLimiter,
  [
    body("email").isEmail().withMessage("Valid email is required"),
    body("firstName").isString().isLength({ min: 3 }).withMessage("First name must be at least 3 characters"),
    body("lastName").isString().isLength({ min: 3 }).withMessage("Last name must be at least 3 characters"),
    body("phoneNumber")
      .isString()
      .matches(/^0[7-9][0-1]\d{8}$/)
      .withMessage("Invalid Nigerian phone number"),
    body("password")
      .isString()
      .isLength({ min: 8 })
      .withMessage("Password must be at least 8 characters long"),
  ],
  userCreate
);

// ── Login ────────────────────────────────────────────────────
myRoute.post(
  "/login",
  authRateLimiter,
  [
    body("email").isEmail().withMessage("Email is required"),
    body("password").isString().isLength({ min: 6 }).withMessage("Password is required"),
  ],
  userLogin
);

export default myRoute;
