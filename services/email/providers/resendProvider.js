import { Resend } from "resend";

const resend = new Resend(process.env.RESEND_API_KEY);
const FROM   = process.env.EMAIL_FROM || "DataSmart <no-reply@datasmart.com.ng>";

export async function sendViaResend({ to, subject, html, attachments = [] }) {
  const payload = { from: FROM, to, subject, html };
  if (attachments.length > 0) payload.attachments = attachments;

  const result = await resend.emails.send(payload);
  console.log(`[EMAIL] Resend → ${to} | ${subject} | ${new Date().toISOString()}`);
  return result;
}
