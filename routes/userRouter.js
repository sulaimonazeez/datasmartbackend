import express from "express";
import { userCreate } from "../controllers/createController.js";
import { userLogin }  from "../controllers/loginController.js";
import { body }       from "express-validator";
import { authRateLimiter } from "../middleware/upstashAuthRateLimiter.js";

const myRoute = express.Router();

// ── Auth rate limiter now lives in middleware/upstashAuthRateLimiter.js (Redis-backed) ──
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
