// controllers/receiptController.js
//
// On-demand PDF receipt download. Generated fresh from the Purchase
// document every time (see services/receiptService.js) — no file
// storage involved, so there's nothing that can go stale or go
// missing.

import Purchase from "../models/PurchaseSchema.js";
import User from "../models/UserDb.js";
import { generateReceiptPdfBuffer } from "../services/receiptService.js";

async function streamReceipt({ purchase, user, res }) {
  const pdfBuffer = await generateReceiptPdfBuffer({ purchase, user });
  res.setHeader("Content-Type", "application/pdf");
  res.setHeader(
    "Content-Disposition",
    `inline; filename="PayStar-Receipt-${purchase.reference}.pdf"`
  );
  res.send(pdfBuffer);
}

// ── GET /transaction/:id/receipt — owner-only ──────────────────
export const getReceiptPdf = async (req, res) => {
  try {
    const purchase = await Purchase.findOne({ _id: req.params.id, user: req.user.id });
    if (!purchase) return res.status(404).json({ message: "Transaction not found" });

    // req.user already carries firstName/lastName/email from the JWT
    // payload (see loginController) — no extra DB round trip needed.
    await streamReceipt({
      purchase,
      user: { firstName: req.user.firstName, lastName: req.user.lastName, email: req.user.email },
      res,
    });
  } catch (err) {
    console.error("Receipt generation error:", err.message);
    res.status(500).json({ message: "Failed to generate receipt" });
  }
};

// ── GET /admin/transactions/:id/receipt — any transaction ──────
export const getReceiptPdfAsAdmin = async (req, res) => {
  try {
    const purchase = await Purchase.findById(req.params.id);
    if (!purchase) return res.status(404).json({ message: "Transaction not found" });

    const user = await User.findById(purchase.user).select("firstName lastName email");
    if (!user) return res.status(404).json({ message: "Transaction owner not found" });

    await streamReceipt({ purchase, user, res });
  } catch (err) {
    console.error("Admin receipt generation error:", err.message);
    res.status(500).json({ message: "Failed to generate receipt" });
  }
};
