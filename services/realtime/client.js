// services/realtime/client.js
//
// Thin wrapper around the Supabase client used ONLY as a realtime
// transport (Broadcast). No DataSmart data is ever stored in Supabase.
//
// If SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY are not set, `enabled` is
// false and every publish() call becomes a silent no-op — this lets the
// code ship to production before Supabase is provisioned, per the
// staged rollout (deploy → set backend vars → enable frontend → go live).

import { createClient } from "@supabase/supabase-js";

const SUPABASE_URL = process.env.SUPABASE_URL || "";
const SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || "";

export const enabled = Boolean(SUPABASE_URL && SUPABASE_SERVICE_ROLE_KEY);

if (!enabled) {
  console.warn(
    "[REALTIME] SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY not set — realtime publishing disabled (no-op mode)."
  );
}

// Service-role client. Server-side only — never send this key or client
// to the frontend. Used exclusively to publish Broadcast events.
export const supabase = enabled
  ? createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
      auth: { persistSession: false },
    })
  : null;
