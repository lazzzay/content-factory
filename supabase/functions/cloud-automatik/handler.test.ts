// deno test supabase/functions/cloud-automatik/
import { assert, assertEquals } from "jsr:@std/assert@1";
import { erstelleHandler, type Konfig } from "./handler.ts";
import { darfSenden, istSlotBrief, spracheFuer } from "./logik.ts";

function json(status: number, body: unknown) {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

Deno.test("Freigabe-Tor und Sprache", () => {
  assertEquals(spracheFuer("brand-c"), "en");
  assertEquals(spracheFuer("brand-b"), "de");
  assertEquals(istSlotBrief({ kanal_id: 1, geplant_fuer: "", status: "entwurf", freigabe: "offen", text: "[SLOT-BRIEF Cloud-Automatik]\nx" }), true);
  assertEquals(darfSenden({ kanal_id: 1, geplant_fuer: "2026-12-20T10:00:00.000Z", status: "entwurf", freigabe: "offen", text: "Hallo" }, new Date("2026-12-20T12:00:00.000Z")).ok, false);
  assertEquals(darfSenden({ kanal_id: 1, geplant_fuer: "2026-12-20T10:00:00.000Z", status: "freigegeben", freigabe: "freigegeben", text: "Hallo" }, new Date("2026-12-20T12:00:00.000Z")).ok, true);
});

Deno.test("ohne Geheimnis kein Lauf, ohne Freigabe kein Versand", async () => {
  const aufrufe: string[] = [];
  const fakeFetch: typeof fetch = (input) => {
    const url = String(input);
    aufrufe.push(url);
    if (url.includes("/auth/v1/token")) return Promise.resolve(json(200, { access_token: "tok" }));
    if (url.includes("/auth/v1/user")) return Promise.resolve(json(200, { id: "u1" }));
    if (url.includes("/rpc/ist_mitglied")) return Promise.resolve(json(200, true));
    if (url.includes("posting_kanaele")) {
      return Promise.resolve(json(200, [{
        id: 1, schluessel: "brand-b|mastodon|brand-b", marke: "brand-b", plattform: "Mastodon",
        plattform_code: "mastodon", handle: "brand-b", veroeffentlichung: "official_api",
        aktiv: true, anschluss: "bereit", automatisch: true, bestaetigt: true,
      }]));
    }
    if (url.includes("posting_beitraege") && !url.includes("id=eq.")) {
      return Promise.resolve(json(200, [{
        id: 9, kanal_id: 1, geplant_fuer: "2026-12-19T10:00:00.000Z", status: "entwurf",
        freigabe: "offen", titel: "x", text: "Noch nicht frei", medien: [],
        posting_kanaele: { schluessel: "brand-b|mastodon|brand-b", anschluss: "bereit", automatisch: true, bestaetigt: true, veroeffentlichung: "official_api", handle: "brand-b", aktiv: true },
      }]));
    }
    if (url.includes("cloud_automatik") || url.includes("rpc/cloud_automatik_stand")) {
      return Promise.resolve(json(200, url.includes("stand") ? 28 : []));
    }
    return Promise.resolve(json(200, []));
  };

  const k: Konfig = {
    supabaseUrl: "https://example.supabase.co",
    anonKey: "anon",
    token: "geheim",
    email: "technik@example.test",
    passwort: "x",
    zugangJson: "",
    trocken: true,
    fetch: fakeFetch,
  };
  const handler = erstelleHandler(k);
  const ohne = await handler(new Request("https://example.supabase.co/functions/v1/cloud-automatik", { method: "POST" }));
  assertEquals(ohne.status, 401);

  const lauf = await handler(new Request("https://example.supabase.co/functions/v1/cloud-automatik?teil=dispatch", {
    method: "POST",
    headers: { Authorization: "Bearer geheim" },
  }));
  assertEquals(lauf.status, 200);
  const body = await lauf.json();
  assertEquals(body.bericht.gesendet, 0);
  assertEquals(aufrufe.some((u) => u.includes("mastodon.social") || u.includes("api.x.com")), false);
});
