import axios from "axios";

const SENDER = {
  name:  process.env.BREVO_SENDER_NAME  || "PayStar",
  email: process.env.BREVO_SENDER_EMAIL || "noreply@paystar.com.ng",
};

export async function sendViaBrevo({ to, subject, html, attachments = [] }) {
  const payload = {
    sender:      SENDER,
    to:          [{ email: to }],
    subject,
    htmlContent: html,
  };

  if (attachments.length > 0) {
    payload.attachment = attachments.map(a => ({
      name:    a.filename,
      content: Buffer.isBuffer(a.content)
        ? a.content.toString("base64")
        : a.content,
    }));
  }

  const result = await axios.post(
    "https://api.brevo.com/v3/smtp/email",
    payload,
    {
      headers: {
        "api-key":      process.env.BREVO_API_KEY,
        "Content-Type": "application/json",
        "Accept":       "application/json",
      },
    }
  );

  console.log(`[EMAIL] Brevo → ${to} | ${subject} | ${new Date().toISOString()}`);
  return result.data;
}
