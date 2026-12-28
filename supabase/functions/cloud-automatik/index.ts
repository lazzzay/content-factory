// cloud-automatik: tägliche Slot-Deckung und Dispatch freigegebener Beiträge.
// Zugang: CLOUD_AUTOMATIK_TOKEN (Cron) oder Gründer-JWT. Sendet nichts ohne Freigabe.
// Deploy: supabase functions deploy cloud-automatik --project-ref your-project-ref --no-verify-jwt
// Secrets: CLOUD_AUTOMATIK_TOKEN, POSTING_EMAIL, POSTING_PASSWORT, optional POSTING_ZUGANG_JSON.
// SUPABASE_URL und SUPABASE_ANON_KEY setzt Supabase. Kein service_role.

import { erstelleHandler } from "./handler.ts";

Deno.serve(erstelleHandler({
  supabaseUrl: Deno.env.get("SUPABASE_URL") ?? Deno.env.get("POSTING_URL") ?? "",
  anonKey: Deno.env.get("SUPABASE_ANON_KEY") ?? Deno.env.get("POSTING_ANON_KEY") ?? "",
  token: Deno.env.get("CLOUD_AUTOMATIK_TOKEN") ?? Deno.env.get("CRON_SECRET") ?? "",
  email: Deno.env.get("POSTING_EMAIL") ?? "",
  passwort: Deno.env.get("POSTING_PASSWORT") ?? "",
  zugangJson: Deno.env.get("POSTING_ZUGANG_JSON") ?? "",
  trocken: (Deno.env.get("CLOUD_AUTOMATIK_TROCKEN") ?? "") === "ja",
  fetch: (input, init) => fetch(input, init),
}));
