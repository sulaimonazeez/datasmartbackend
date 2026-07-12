import express from "express";
import rateLimit from "express-rate-limit";
import { verifyToken } from "../middleware/authMiddleware.js";
import { requirePinToken } from "../middleware/requirePinToken.js";
import {
  createVirtualCard,
  getUserCards,
  getCardDetails,
  fundCard,
  freezeCard,
  unfreezeCard,
  terminateCard,
  withdrawFromCard,
} from "../controllers/virtualCardController.js";

const cardRouter = express.Router();

// Rate limiter — max 3 card creations per day per user
const createCardLimiter = rateLimit({
  windowMs: 24 * 60 * 60 * 1000,
  max: 3,
  keyGenerator: (req) => req.user?.id || req.ip,
  message: { message: "Too many card creation attempts. Try again tomorrow." },
});

// ── Routes ───────────────────────────────────────────────────────────
cardRouter.post("/create",              verifyToken, createCardLimiter, createVirtualCard);
cardRouter.get("/",                     verifyToken, getUserCards);
cardRouter.get("/:cardId",              verifyToken, requirePinToken, getCardDetails);
cardRouter.post("/:cardId/fund",        verifyToken, requirePinToken, fundCard);
cardRouter.post("/:cardId/freeze",      verifyToken, freezeCard);
cardRouter.post("/:cardId/unfreeze",    verifyToken, unfreezeCard);
cardRouter.post("/:cardId/terminate",   verifyToken, terminateCard);
cardRouter.post("/:cardId/withdraw",    verifyToken, requirePinToken, withdrawFromCard);

export default cardRouter;
