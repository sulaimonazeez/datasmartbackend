// services/notification/providers/PushProvider.js
//
// Placeholder — implements the standard provider interface so the
// engine and admin UI already treat "push" as a real channel. Wire up
// FCM/APNs/web-push here when ready; nothing else needs to change.

export const channel = "push";

export async function send(_campaign, _user) {
  return { success: false, error: "Push channel is not yet implemented." };
}
