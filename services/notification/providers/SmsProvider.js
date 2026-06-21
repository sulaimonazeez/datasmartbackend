// services/notification/providers/SmsProvider.js
//
// Placeholder — implements the standard provider interface so the
// engine and admin UI already treat "sms" as a real channel. Wire up
// an actual SMS gateway (Termii, Africa's Talking, Twilio, etc.) here
// when ready; nothing else in the system needs to change.

export const channel = "sms";

export async function send(_campaign, _user) {
  return { success: false, error: "SMS channel is not yet implemented." };
}
