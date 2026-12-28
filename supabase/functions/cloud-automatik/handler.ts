// Cloud-Automatik als Edge Function. Cron mit Geheimnis oder Gründer-Login.
// Deckung legt Slot-Briefe an. Dispatch sendet nur freigegebene, fällige Beiträge
// und nur wenn Zugangsdaten da sind. Fehlt eine Plattform, laufen die anderen weiter.

import {
  adapterBereit, berlinTag, briefZeile, darfSenden, fehlendeSlots, gleich,
  parseZugangJson, spracheFuer, type Beitrag, type Kanal,
} from "./logik.ts";

export type Konfig = {
  supabaseUrl: string;
  anonKey: string;
  token: string;
  email: string;
  passwort: string;
  zugangJson: string;
  trocken: boolean;
  fetch: typeof fetch;
};

type Zeile = Beitrag & {
  posting_kanaele?: Kanal;
  titel?: string;
  text?: string;
  medien?: unknown[];
  zusatz?: Record<string, string>;
  plattform_code?: string;
};

function json(status: number, body: unknown) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
}

async function anmelden(k: Konfig): Promise<string> {
  const res = await k.fetch(`${k.supabaseUrl}/auth/v1/token?grant_type=password`, {
    method: "POST",
    headers: { apikey: k.anonKey, "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({ email: k.email, password: k.passwort }),
  });
  if (!res.ok) throw new Error("Anmeldung fehlgeschlagen (HTTP " + res.status + ")");
  const data = await res.json();
  if (!data || typeof data.access_token !== "string") throw new Error("Anmeldung ohne Token");
  return data.access_token;
}

function restKopf(k: Konfig, token: string, prefer?: string) {
  const headers: Record<string, string> = {
    apikey: k.anonKey,
    Authorization: "Bearer " + token,
    Accept: "application/json",
    "Content-Type": "application/json",
  };
  if (prefer) headers.Prefer = prefer;
  return headers;
}

async function rest(k: Konfig, token: string, pfad: string, init: RequestInit = {}) {
  const res = await k.fetch(`${k.supabaseUrl}/rest/v1/${pfad}`, {
    ...init,
    headers: { ...restKopf(k, token, (init.headers as Record<string, string> | undefined)?.Prefer), ...(init.headers || {}) },
  });
  const text = await res.text();
  let daten: unknown = [];
  if (text) {
    try { daten = JSON.parse(text); } catch { daten = []; }
  }
  return { res, daten };
}

async function senden(k: Konfig, beitrag: Zeile, geheim: Record<string, unknown>): Promise<{ ok: boolean; extern_id?: string; grund?: string }> {
  const code = beitrag.plattform_code || beitrag.posting_kanaele?.plattform_code || "";
  const text = String(beitrag.text || "").trim();
  if (code === "mastodon") {
    const server = String(geheim.server || "").replace(/\/$/, "");
    const res = await k.fetch(server + "/api/v1/statuses", {
      method: "POST",
      headers: { Authorization: "Bearer " + geheim.token, "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ status: text, visibility: "public" }),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok || !body.id) return { ok: false, grund: "Mastodon HTTP " + res.status };
    return { ok: true, extern_id: String(body.id) };
  }
  if (code === "x") {
    const res = await k.fetch("https://api.x.com/2/tweets", {
      method: "POST",
      headers: { Authorization: "Bearer " + geheim.token, "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ text }),
    });
    const body = await res.json().catch(() => ({}));
    const id = body && body.data && body.data.id;
    if (!id) return { ok: false, grund: "X HTTP " + res.status };
    return { ok: true, extern_id: String(id) };
  }
  if (code === "bluesky") {
    const basis = String(geheim.server || "https://bsky.social").replace(/\/$/, "");
    const sitzung = await k.fetch(basis + "/xrpc/com.atproto.server.createSession", {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ identifier: geheim.identifier, password: geheim.passwort }),
    });
    const s = await sitzung.json().catch(() => ({}));
    if (!sitzung.ok || !s.accessJwt || !s.did) return { ok: false, grund: "Bluesky-Anmeldung ohne Sitzung" };
    const res = await k.fetch(basis + "/xrpc/com.atproto.repo.createRecord", {
      method: "POST",
      headers: { Authorization: "Bearer " + s.accessJwt, "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({
        repo: s.did,
        collection: "app.bsky.feed.post",
        record: { $type: "app.bsky.feed.post", text, createdAt: new Date().toISOString() },
      }),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok || !body.uri) return { ok: false, grund: "Bluesky HTTP " + res.status };
    return { ok: true, extern_id: String(body.uri) };
  }
  return { ok: false, grund: "Adapter für " + code + " sendet in diesem Lauf nur Text-Schnittstellen. Der Vercel-Lauf nutzt die vollen Publisher-Adapter." };
}

export function erstelleHandler(k: Konfig): (req: Request) => Promise<Response> {
  return async (req: Request): Promise<Response> => {
    if (req.method === "OPTIONS") {
      return new Response("ok", {
        headers: {
          "Access-Control-Allow-Origin": "*",
          "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-cloud-automatik-token",
          "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
        },
      });
    }
    if (req.method !== "GET" && req.method !== "POST") return json(405, { fehler: "nur GET oder POST" });
    if (!k.supabaseUrl || !k.anonKey) return json(503, { fehler: "nicht eingerichtet" });

    const kopf = req.headers.get("authorization") || "";
    const bearer = kopf.toLowerCase().startsWith("bearer ") ? kopf.slice(7).trim() : "";
    const extra = (req.headers.get("x-cloud-automatik-token") || "").trim();
    const cronOk = !!(k.token && (gleich(bearer, k.token) || gleich(extra, k.token)));

    if (!cronOk) {
      if (!bearer) return json(k.token ? 401 : 503, { fehler: k.token ? "kein Zugang" : "nicht eingerichtet" });
      const userRes = await k.fetch(`${k.supabaseUrl}/auth/v1/user`, {
        headers: { apikey: k.anonKey, Authorization: "Bearer " + bearer },
      });
      if (!userRes.ok) return json(401, { fehler: "kein Zugang" });
      const mitglied = await k.fetch(`${k.supabaseUrl}/rest/v1/rpc/ist_mitglied`, {
        method: "POST",
        headers: { apikey: k.anonKey, Authorization: "Bearer " + bearer, "Content-Type": "application/json" },
        body: JSON.stringify({ rollen: ["gruender"] }),
      });
      const darf = mitglied.ok ? await mitglied.json() : false;
      if (darf !== true) return json(403, { fehler: "nur Gründer oder der Zeitplan" });
    }

    if (!k.email || !k.passwort) return json(503, { fehler: "technisches Konto fehlt" });

    const url = new URL(req.url);
    const teil = url.searchParams.get("teil") || "alles";
    if (!["alles", "deckung", "dispatch"].includes(teil)) return json(400, { fehler: "teil ist alles, deckung oder dispatch" });

    const jetzt = new Date();
    const heute = berlinTag(jetzt);
    const warnungen: string[] = [];
    const bericht = {
      heute, briefe_angelegt: 0, briefe_offen: 0, gesendet: 0, uebersprungen: 0,
      aufgaben: 0, fehler: 0, trocken: 0, warnungen, stand: 0,
    };

    try {
      const token = await anmelden(k);
      const kanaeleRuf = await rest(k, token, "posting_kanaele?select=id,schluessel,marke,plattform,plattform_code,handle,veroeffentlichung,aktiv,anschluss,automatisch,bestaetigt&aktiv=eq.true&order=id.asc");
      if (!kanaeleRuf.res.ok) throw new Error("Kanäle HTTP " + kanaeleRuf.res.status);
      const kanaele = (Array.isArray(kanaeleRuf.daten) ? kanaeleRuf.daten : []) as Kanal[];

      let hatPipeline = true;
      let beitraegeRuf = await rest(k, token, "posting_beitraege?select=id,kanal_id,marke,plattform_code,geplant_fuer,status,freigabe,titel,text,medien,zusatz,pipeline,posting_kanaele(schluessel,anschluss,automatisch,bestaetigt,veroeffentlichung,handle,aktiv)&order=geplant_fuer.asc&limit=2000");
      if (!beitraegeRuf.res.ok) {
        hatPipeline = false;
        beitraegeRuf = await rest(k, token, "posting_beitraege?select=id,kanal_id,marke,plattform_code,geplant_fuer,status,freigabe,titel,text,medien,zusatz,posting_kanaele(schluessel,anschluss,automatisch,bestaetigt,veroeffentlichung,handle,aktiv)&order=geplant_fuer.asc&limit=2000");
      }
      if (!beitraegeRuf.res.ok) throw new Error("Beiträge HTTP " + beitraegeRuf.res.status);
      const beitraege = (Array.isArray(beitraegeRuf.daten) ? beitraegeRuf.daten : []) as Zeile[];

      const standRuf = await rest(k, token, "rpc/cloud_automatik_stand", { method: "POST", body: "{}" });
      bericht.stand = standRuf.res.ok ? Number(standRuf.daten) || 0 : 0;

      const zugang = k.zugangJson ? parseZugangJson(k.zugangJson) : { kanaele: {}, fehler: "" };
      if (zugang.fehler) warnungen.push(zugang.fehler);

      if (teil === "alles" || teil === "deckung") {
        const plan = fehlendeSlots(kanaele, beitraege, heute);
        bericht.briefe_offen = plan.fehlend.length;
        for (const slot of plan.anlegen) {
          if (k.trocken) { bericht.trocken += 1; continue; }
          const zeile = briefZeile(slot.kanal, slot.tag, hatPipeline);
          const angelegt = await rest(k, token, "posting_beitraege", {
            method: "POST",
            headers: { Prefer: "return=representation" },
            body: JSON.stringify(zeile),
          });
          if (!angelegt.res.ok && hatPipeline) {
            const schlank = { kanal_id: slot.kanal.id, geplant_fuer: zeile.geplant_fuer, titel: zeile.titel, text: zeile.text, medien: [] };
            const nochmal = await rest(k, token, "posting_beitraege", {
              method: "POST",
              headers: { Prefer: "return=representation" },
              body: JSON.stringify(schlank),
            });
            if (!nochmal.res.ok) {
              bericht.fehler += 1;
              warnungen.push("Slot " + slot.kanal.handle + " HTTP " + nochmal.res.status + (nochmal.daten && (nochmal.daten as { message?: string }).message ? ": " + String((nochmal.daten as { message?: string }).message).slice(0, 120) : ""));
              continue;
            }
            const neu = Array.isArray(nochmal.daten) ? nochmal.daten[0] as Zeile : null;
            if (neu) { bericht.briefe_angelegt += 1; beitraege.push(neu); }
          } else if (!angelegt.res.ok) {
            bericht.fehler += 1;
            warnungen.push("Slot " + slot.kanal.handle + " HTTP " + angelegt.res.status + (angelegt.daten && (angelegt.daten as { message?: string }).message ? ": " + String((angelegt.daten as { message?: string }).message).slice(0, 120) : ""));
          } else {
            const neu = Array.isArray(angelegt.daten) ? angelegt.daten[0] as Zeile : null;
            if (neu) {
              bericht.briefe_angelegt += 1;
              beitraege.push(neu);
              await rest(k, token, "cloud_automatik_slots?on_conflict=kanal_id,tag", {
                method: "POST",
                headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
                body: JSON.stringify({
                  kanal_id: slot.kanal.id, tag: slot.tag, beitrag_id: neu.id, stand: "brief",
                  sprache: spracheFuer(slot.kanal.marke),
                }),
              });
            }
          }
        }
        if (plan.rest) warnungen.push(plan.rest + " weitere Lücken bleiben für den nächsten Lauf.");
      }

      if (teil === "alles" || teil === "dispatch") {
        const faellig = beitraege.filter((b) => darfSenden(b, jetzt).ok).slice(0, 10);
        for (const post of faellig) {
          const kanal = post.posting_kanaele || kanaele.find((x) => x.id === post.kanal_id);
          if (!kanal || kanal.veroeffentlichung !== "official_api" || !kanal.automatisch || !kanal.bestaetigt || kanal.anschluss !== "bereit") {
            bericht.uebersprungen += 1;
            continue;
          }
          const geheim = (zugang.kanaele as Record<string, Record<string, unknown>>)[kanal.schluessel];
          if (!adapterBereit(kanal.plattform_code, geheim)) {
            bericht.uebersprungen += 1;
            warnungen.push((kanal.plattform_code || "kanal") + ": keine Zugangsdaten. Nichts gesendet.");
            continue;
          }
          if (!["mastodon", "x", "bluesky"].includes(kanal.plattform_code)) {
            bericht.uebersprungen += 1;
            warnungen.push((kanal.plattform_code || "kanal") + ": voller Adapter liegt im Vercel-Lauf. Nichts gesendet.");
            continue;
          }
          if (k.trocken) { bericht.trocken += 1; continue; }
          const belegt = await rest(k, token, `posting_beitraege?id=eq.${post.id}&status=eq.freigegeben&freigabe=eq.freigegeben`, {
            method: "PATCH",
            headers: { Prefer: "return=representation" },
            body: JSON.stringify({ status: "in_arbeit" }),
          });
          if (!belegt.res.ok || !Array.isArray(belegt.daten) || belegt.daten.length !== 1) continue;
          try {
            const antwort = await senden(k, post, geheim);
            if (antwort.ok && antwort.extern_id) {
              await rest(k, token, `posting_beitraege?id=eq.${post.id}&status=eq.in_arbeit`, {
                method: "PATCH",
                headers: { Prefer: "return=minimal" },
                body: JSON.stringify({ status: "veroeffentlicht", extern_id: antwort.extern_id, ergebnis: "Veröffentlicht" }),
              });
              bericht.gesendet += 1;
            } else {
              await rest(k, token, `posting_beitraege?id=eq.${post.id}&status=eq.in_arbeit`, {
                method: "PATCH",
                headers: { Prefer: "return=minimal" },
                body: JSON.stringify({ status: "fehlgeschlagen", ergebnis: (antwort.grund || "Fehler").slice(0, 400) }),
              });
              bericht.fehler += 1;
            }
          } catch (e) {
            await rest(k, token, `posting_beitraege?id=eq.${post.id}&status=eq.in_arbeit`, {
              method: "PATCH",
              headers: { Prefer: "return=minimal" },
              body: JSON.stringify({ status: "fehlgeschlagen", ergebnis: String(e instanceof Error ? e.message : e).slice(0, 400) }),
            });
            bericht.fehler += 1;
          }
        }
        bericht.aufgaben = beitraege.filter((b) => b.status === "manuell" && b.freigabe === "freigegeben").length;
      }

      if (!k.trocken) {
        await rest(k, token, "cloud_automatik_laeufe", {
          method: "POST",
          headers: { Prefer: "return=minimal" },
          body: JSON.stringify({
            art: teil,
            status: bericht.fehler ? "warnung" : "ok",
            bericht: {
              briefe_angelegt: bericht.briefe_angelegt,
              gesendet: bericht.gesendet,
              uebersprungen: bericht.uebersprungen,
              fehler: bericht.fehler,
              warnungen: warnungen.slice(0, 40),
            },
          }),
        });
      }

      return json(200, { ok: true, bericht });
    } catch (e) {
      return json(500, { fehler: String(e instanceof Error ? e.message : e).slice(0, 180) });
    }
  };
}
