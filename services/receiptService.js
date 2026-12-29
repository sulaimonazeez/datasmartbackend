// services/receiptService.js
//
// Receipt & Invoice System. Two jobs:
//   1. generateReceiptPdfBuffer() — render a Purchase doc into a PDF
//      buffer ON DEMAND (no file storage / S3 needed — this project
//      has no object storage configured, and on-demand generation
//      from the Purchase document is always correct vs. a stale
//      pre-rendered file). Used by both the user-facing download
//      endpoint and the auto-emailed receipt.
//   2. emailReceiptIfSuccessful() — fire-and-forget hook called from
//      the purchase-success code paths (same place as
//      referralService.processSuccessfulPurchase and
//      securityService.flagSuspiciousTransaction). Generates the PDF
//      and emails it as an attachment via Resend. Never throws.

import PDFDocument from "pdfkit";
import { sendTransactionReceipt } from "./email/EmailService.js";
import { naira, fmtDate } from "./emailService.js";

const SERVICE_LABELS = {
  data: "Data Bundle",
  airtime: "Airtime Top-up",
  cable: "Cable TV Subscription",
  electricity: "Electricity Bill",
};

const STATUS_COLORS = {
  success: "#16A34A",
  pending: "#D97706",
  failed: "#DC2626",
};

// ── 1. PDF generation ──────────────────────────────────────────
// Returns a Promise<Buffer>. Pure function of (purchase, user) — safe
// to call as many times as needed, nothing is persisted.
export function generateReceiptPdfBuffer({ purchase, user }) {
  return new Promise((resolve, reject) => {
    try {
      const doc = new PDFDocument({ size: "A4", margin: 50 });
      const chunks = [];
      doc.on("data", (chunk) => chunks.push(chunk));
      doc.on("end", () => resolve(Buffer.concat(chunks)));
      doc.on("error", reject);

      const gold = "#F0A500";
      const dark = "#111827";
      const grey = "#6B7280";
      const statusColor = STATUS_COLORS[purchase.status] || grey;
      const serviceLabel = SERVICE_LABELS[purchase.serviceType] || purchase.serviceType;

      // ── Header band ──
      doc.rect(0, 0, doc.page.width, 90).fill(gold);
      doc.fillColor("#000").fontSize(22).font("Helvetica-Bold").text("DataSmart", 50, 30);
      doc.fontSize(9).font("Helvetica").fillColor("#3a2e00").text("PAYMENT RECEIPT", 50, 58);

      doc.fillColor(dark);
      doc.moveDown(3.5);

      // ── Status badge + receipt meta (top right) ──
      const topY = 110;
      doc.fontSize(10).fillColor(grey).text("Receipt for", 50, topY);
      doc.fontSize(13).fillColor(dark).font("Helvetica-Bold").text(serviceLabel, 50, topY + 14);

      doc.fontSize(9).fillColor(grey).font("Helvetica").text("STATUS", 400, topY, { width: 145, align: "right" });
      doc
        .fontSize(13)
        .font("Helvetica-Bold")
        .fillColor(statusColor)
        .text(purchase.status.toUpperCase(), 400, topY + 14, { width: 145, align: "right" });

      doc.moveDown(2);
      doc.moveTo(50, 165).lineTo(545, 165).strokeColor("#E5E7EB").stroke();

      // ── Customer + transaction info ──
      let y = 180;
      const row = (label, value, valueColor = dark) => {
        doc.fontSize(9).fillColor(grey).font("Helvetica").text(label, 50, y);
        doc.fontSize(11).fillColor(valueColor).font("Helvetica-Bold").text(String(value ?? "—"), 220, y, { width: 325, align: "right" });
        y += 26;
      };

      row("Customer Name", `${user.firstName} ${user.lastName}`);
      row("Customer Email", user.email);
      row("Transaction Reference", purchase.reference);
      row("Date & Time", fmtDate(purchase.createdAt));
      if (purchase.phone) row("Recipient / Phone", purchase.phone);
      if (purchase.planId) row("Plan", purchase.planId);

      doc.moveTo(50, y + 4).lineTo(545, y + 4).strokeColor("#E5E7EB").stroke();
      y += 24;

      // ── Amount highlight box ──
      doc.roundedRect(50, y, 495, 70, 8).fillAndStroke("#FFF8E7", "#F0A500");
      doc.fontSize(10).fillColor(grey).font("Helvetica").text("AMOUNT", 70, y + 14);
      doc.fontSize(26).fillColor(dark).font("Helvetica-Bold").text(naira(purchase.amount || 0), 70, y + 32);
      y += 95;

      if (purchase.message) {
        doc.fontSize(9).fillColor(grey).font("Helvetica").text("Provider Message", 50, y);
        doc.fontSize(10).fillColor(dark).text(purchase.message, 50, y + 14, { width: 495 });
        y += 50;
      }

      // ── Footer ──
      doc.fontSize(8).fillColor(grey).font("Helvetica").text(
        "This is a system-generated receipt and does not require a signature. " +
          "For support, contact support@datasmart.com.ng.",
        50,
        750,
        { width: 495, align: "center" }
      );
      doc.text(`Generated ${fmtDate(new Date())}`, 50, 765, { width: 495, align: "center" });

      doc.end();
    } catch (err) {
      reject(err);
    }
  });
}

// ── 2. Fire-and-forget hook: email the receipt on a successful purchase ──
export async function emailReceiptIfSuccessful({ purchase, user }) {
  try {
    if (purchase.status !== "success") return;

    const pdfBuffer = await generateReceiptPdfBuffer({ purchase, user });
    await sendTransactionReceipt({
      to: user.email,
      firstName: user.firstName,
      purchase,
      pdfBuffer,
    });
  } catch (err) {
    console.error("[receipt] emailReceiptIfSuccessful failed:", err.message);
  }
}
