// services/realtime/publish.js
//
// The ONLY way business logic should talk to Supabase Realtime.
// Controllers/services must never import the Supabase client directly —
// they call publish(topic, event, payload) and forget about it.
//
// Contract (non-negotiable, see realtime plan §7 and §19):
//   - Called AFTER the authoritative MongoDB write has already succeeded.
//   - Never throws. Never awaited on the request/webhook critical path.
//   - A Supabase outage, timeout, or misconfiguration can never fail a
//     transaction, a wallet credit/debit, or a webhook response.
//   - Realtime is a UI signal only — it never carries the authority to
//     change financial state, and the frontend must treat it as such.

import crypto from "crypto";
import { supabase, enabled } from "./client.js";

/**
 * Publish a realtime event to a channel. Fire-and-forget: callers should
 * NOT await this on a path that a user or webhook is waiting on.
 *
 * @param {string} topic - e.g. `user:${userId}` or `reseller:${resellerId}`
 * @param {"balance"|"transaction"|"notification"} event
 * @param {object} payload - minimal UI data only; never tokens/PINs/secrets
 */
export function publish(topic, event, payload) {
  if (!enabled) return; // no-op until Supabase is provisioned

  const message = {
    eventId: crypto.randomUUID(),
    event,
    timestamp: new Date().toISOString(),
    ...payload,
  };

  supabase
    .channel(topic)
    .send({ type: "broadcast", event, payload: message })
    .then((status) => {
      if (status !== "ok") {
        console.error("[REALTIME] publish_failed", { topic, event, status });
      }
    })
    .catch((err) => {
      console.error("[REALTIME] publish_failed", {
        topic,
        event,
        error: err?.message || String(err),
      });
    });
}

export function publishBalance(userId, balance) {
  publish(`user:${userId}`, "balance", { balance });
}

export function publishResellerBalance(resellerId, balance) {
  publish(`reseller:${resellerId}`, "balance", { balance });
}

export function publishTransaction(userId, { reference, status, header, amount }) {
  publish(`user:${userId}`, "transaction", { reference, status, header, amount });
}

export function publishNotification(userId, { id, title, body, type, createdAt }) {
  publish(`user:${userId}`, "notification", { id, title, body, type, createdAt });
}
