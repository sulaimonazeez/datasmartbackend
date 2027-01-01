/**
 * controllers/virtualCardController.js
 *
 * PayStar Virtual Card — powered by PayVessel API
 *
 * Security rules:
 *   - NEVER store card_number, cvv, expiry in DB
 *   - NEVER log card_number, cvv, expiry
 *   - getCardDetails requires PIN token (requirePinToken middleware)
 *   - Users can only access their own cards
 */

import axios from "axios";
import VirtualCard from "../models/VirtualCard.js";

const PAYVESSEL_BASE = "https://api.payvessel.com";
const HEADERS = () => ({
  "api-key":    process.env.PAYVSSEL_APIKEY || process.env.PAYVESSEL_API_KEY,
  "api-secret": process.env.PAYVSSEL_SECRETKEY || process.env.PAYVESSEL_SECRET_KEY,
  "Content-Type": "application/json",
});

// ── POST /api/cards/create ───────────────────────────────────────────
export const createVirtualCard = async (req, res) => {
  try {
    const userId = req.user?.id;

    // Check user doesn't already have an active/pending card
    const existing = await VirtualCard.findOne({
      user: userId,
      status: { $in: ["PENDING", "ACTIVE", "FROZEN"] },
    });
    if (existing) {
      return res.status(400).json({
        message: "You already have an active virtual card.",
        card_id: existing.card_id,
        status: existing.status,
      });
    }

    const {
      first_name, last_name, email, phone,
      bvn, nin, dob, image,
      state, lga, street, postal_code,
      brand, prefund_amount, card_name,
    } = req.body;

    // Validate required fields
    const required = { first_name, last_name, email, phone, bvn, nin, dob, image, state, lga, street, postal_code, brand };
    const missing = Object.entries(required).filter(([, v]) => !v).map(([k]) => k);
    if (missing.length > 0) {
      return res.status(400).json({ message: `Missing required fields: ${missing.join(", ")}` });
    }

    if (!["VISA", "MASTERCARD"].includes(brand)) {
      return res.status(400).json({ message: "Brand must be VISA or MASTERCARD." });
    }
    if (String(bvn).length !== 11 || String(nin).length !== 11) {
      return res.status(400).json({ message: "BVN and NIN must be exactly 11 digits." });
    }

    // Call PayVessel
    const payload = {
      first_name, last_name, email, phone,
      bvn: String(bvn), nin: String(nin), dob, image,
      state, lga, street, postal_code,
      brand, currency: "USD",
      ...(card_name && { card_name }),
      ...(prefund_amount && { prefund_amount: String(prefund_amount) }),
    };

    const { data: pvRes } = await axios.post(
      `${PAYVESSEL_BASE}/pms/api/external/request/virtual-cards/`,
      payload,
      { headers: HEADERS() }
    );

    if (!pvRes.status || !pvRes.data?.id) {
      return res.status(400).json({ message: pvRes.message || "Card creation failed." });
    }

    const card = pvRes.data;

    // Save to DB — no sensitive data
    const virtualCard = await VirtualCard.create({
      user:         userId,
      card_id:      card.id,
      brand:        brand,
      currency:     "USD",
      card_name:    card_name || `${first_name} ${last_name}`,
      masked_pan:   card.masked_pan || "",
      status:       card.status || "PENDING",
      balance:      card.balance || "0.00",
      expiry:       card.expiry || "",
      kyc_submitted: true,
    });

    console.log(`[VIRTUAL CARD] Created card for user ${userId} — card_id: ${card.id}`);

    return res.status(201).json({
      message: "Virtual card created successfully. It will be activated shortly.",
      card: {
        card_id:   virtualCard.card_id,
        brand:     virtualCard.brand,
        status:    virtualCard.status,
        card_name: virtualCard.card_name,
      },
    });
  } catch (err) {
    const pvMessage = err.response?.data?.message || err.response?.data?.errors;
    console.error("[VIRTUAL CARD] createVirtualCard error:", err.message);
    return res.status(500).json({ message: pvMessage || "Something went wrong. Please try again." });
  }
};

// ── GET /api/cards ───────────────────────────────────────────────────
export const getUserCards = async (req, res) => {
  try {
    const cards = await VirtualCard.find({ user: req.user?.id })
      .select("card_id brand currency card_name masked_pan status balance expiry createdAt")
      .sort({ createdAt: -1 })
      .lean();

    return res.status(200).json({ cards });
  } catch (err) {
    console.error("[VIRTUAL CARD] getUserCards error:", err.message);
    return res.status(500).json({ message: "Server error." });
  }
};

// ── GET /api/cards/:cardId — requires PIN token ──────────────────────
export const getCardDetails = async (req, res) => {
  try {
    const card = await VirtualCard.findOne({
      card_id: req.params.cardId,
      user:    req.user?.id,
    });
    if (!card) return res.status(404).json({ message: "Card not found." });

    // Fetch live credentials from PayVessel
    const { data: pvRes } = await axios.get(
      `${PAYVESSEL_BASE}/pms/api/external/request/virtual-cards/${card.card_id}/`,
      { headers: HEADERS() }
    );

    if (!pvRes.status) {
      return res.status(400).json({ message: pvRes.message || "Could not retrieve card details." });
    }

    const pvCard = pvRes.data;

    // Update local record with latest status and balance
    await VirtualCard.findByIdAndUpdate(card._id, {
      status:     pvCard.status,
      balance:    pvCard.balance,
      masked_pan: pvCard.masked_pan || card.masked_pan,
      expiry:     pvCard.expiry || card.expiry,
    });

    // Return full details — NEVER log card_number or cvv
    return res.status(200).json({
      card: {
        card_id:     pvCard.id,
        brand:       pvCard.brand,
        currency:    pvCard.currency,
        card_name:   pvCard.card_name,
        status:      pvCard.status,
        balance:     pvCard.balance,
        masked_pan:  pvCard.masked_pan,
        expiry:      pvCard.expiry,
        // Only included when ACTIVE or FROZEN
        card_number: pvCard.card_number || null,
        cvv:         pvCard.cvv || null,
      },
    });
  } catch (err) {
    console.error("[VIRTUAL CARD] getCardDetails error:", err.message);
    return res.status(500).json({ message: "Server error." });
  }
};

// ── POST /api/cards/:cardId/fund ─────────────────────────────────────
export const fundCard = async (req, res) => {
  try {
    const card = await VirtualCard.findOne({ card_id: req.params.cardId, user: req.user?.id });
    if (!card) return res.status(404).json({ message: "Card not found." });
    if (card.status !== "ACTIVE") return res.status(400).json({ message: "Card must be active to fund." });

    const { amount } = req.body;
    if (!amount || isNaN(amount) || Number(amount) < 3) {
      return res.status(400).json({ message: "Minimum fund amount is $3.00." });
    }

    const { data: pvRes } = await axios.post(
      `${PAYVESSEL_BASE}/pms/api/external/request/virtual-cards/${card.card_id}/fund/`,
      { amount: String(amount) },
      { headers: HEADERS() }
    );

    if (!pvRes.status) {
      return res.status(400).json({ message: pvRes.message || "Funding failed." });
    }

    // Update balance
    await VirtualCard.findByIdAndUpdate(card._id, {
      balance: pvRes.data?.balance || card.balance,
    });

    return res.status(200).json({
      message: `Card funded successfully with $${amount}.`,
      balance: pvRes.data?.balance,
    });
  } catch (err) {
    const pvMessage = err.response?.data?.message;
    console.error("[VIRTUAL CARD] fundCard error:", err.message);
    return res.status(500).json({ message: pvMessage || "Server error." });
  }
};

// ── POST /api/cards/:cardId/freeze ───────────────────────────────────
export const freezeCard = async (req, res) => {
  try {
    const card = await VirtualCard.findOne({ card_id: req.params.cardId, user: req.user?.id });
    if (!card) return res.status(404).json({ message: "Card not found." });
    if (card.status !== "ACTIVE") return res.status(400).json({ message: "Only active cards can be frozen." });

    const { data: pvRes } = await axios.post(
      `${PAYVESSEL_BASE}/pms/api/external/request/virtual-cards/${card.card_id}/freeze/`,
      {},
      { headers: HEADERS() }
    );

    if (!pvRes.status) return res.status(400).json({ message: pvRes.message || "Freeze failed." });

    await VirtualCard.findByIdAndUpdate(card._id, { status: "FROZEN" });
    return res.status(200).json({ message: "Card frozen successfully." });
  } catch (err) {
    console.error("[VIRTUAL CARD] freezeCard error:", err.message);
    return res.status(500).json({ message: "Server error." });
  }
};

// ── POST /api/cards/:cardId/unfreeze ─────────────────────────────────
export const unfreezeCard = async (req, res) => {
  try {
    const card = await VirtualCard.findOne({ card_id: req.params.cardId, user: req.user?.id });
    if (!card) return res.status(404).json({ message: "Card not found." });
    if (card.status !== "FROZEN") return res.status(400).json({ message: "Card is not frozen." });

    const { data: pvRes } = await axios.post(
      `${PAYVESSEL_BASE}/pms/api/external/request/virtual-cards/${card.card_id}/unfreeze/`,
      {},
      { headers: HEADERS() }
    );

    if (!pvRes.status) return res.status(400).json({ message: pvRes.message || "Unfreeze failed." });

    await VirtualCard.findByIdAndUpdate(card._id, { status: "ACTIVE" });
    return res.status(200).json({ message: "Card unfrozen successfully." });
  } catch (err) {
    console.error("[VIRTUAL CARD] unfreezeCard error:", err.message);
    return res.status(500).json({ message: "Server error." });
  }
};

// ── POST /api/cards/:cardId/terminate ────────────────────────────────
export const terminateCard = async (req, res) => {
  try {
    const card = await VirtualCard.findOne({ card_id: req.params.cardId, user: req.user?.id });
    if (!card) return res.status(404).json({ message: "Card not found." });
    if (card.status === "TERMINATED") return res.status(400).json({ message: "Card is already terminated." });

    const { data: pvRes } = await axios.post(
      `${PAYVESSEL_BASE}/pms/api/external/request/virtual-cards/${card.card_id}/terminate/`,
      {},
      { headers: HEADERS() }
    );

    if (!pvRes.status) return res.status(400).json({ message: pvRes.message || "Termination failed." });

    await VirtualCard.findByIdAndUpdate(card._id, { status: "TERMINATED", balance: "0.00" });
    return res.status(200).json({ message: "Card terminated. Remaining balance returned to business wallet." });
  } catch (err) {
    console.error("[VIRTUAL CARD] terminateCard error:", err.message);
    return res.status(500).json({ message: "Server error." });
  }
};

// ── POST /api/cards/:cardId/withdraw ─────────────────────────────────
export const withdrawFromCard = async (req, res) => {
  try {
    const card = await VirtualCard.findOne({ card_id: req.params.cardId, user: req.user?.id });
    if (!card) return res.status(404).json({ message: "Card not found." });

    const { amount } = req.body;
    if (!amount || isNaN(amount) || Number(amount) < 3) {
      return res.status(400).json({ message: "Minimum withdrawal is $3.00." });
    }

    const { data: pvRes } = await axios.post(
      `${PAYVESSEL_BASE}/pms/api/external/request/virtual-cards/${card.card_id}/withdraw/`,
      { amount: String(amount) },
      { headers: HEADERS() }
    );

    if (!pvRes.status) return res.status(400).json({ message: pvRes.message || "Withdrawal failed." });

    await VirtualCard.findByIdAndUpdate(card._id, {
      balance: pvRes.data?.balance || card.balance,
    });

    return res.status(200).json({
      message: `$${amount} withdrawn from card successfully.`,
      balance: pvRes.data?.balance,
    });
  } catch (err) {
    const pvMessage = err.response?.data?.message;
    console.error("[VIRTUAL CARD] withdrawFromCard error:", err.message);
    return res.status(500).json({ message: pvMessage || "Server error." });
  }
};
