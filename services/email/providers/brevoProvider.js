// Placeholder — Brevo requires static IP which is incompatible
// with Vercel/dynamic cloud. All emails route through Resend.
import { sendViaResend } from "./resendProvider.js";
export async function sendViaBrevo(opts) {
  return sendViaResend(opts);
}
