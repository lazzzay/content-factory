/* Ein Cloud-Lauf: zuerst fällige freigegebene Beiträge dispatchen, danach Tagesdeckung anlegen.
   Ohne Freigabe wird nichts gesendet. Fehlende Zugangsdaten einer Plattform halten die anderen nicht auf. */
import { createRequire } from 'node:module';
import { lauf as publisherLauf } from '../publisher/logik.mjs';
import { erstelleDb as publisherDb, anmelden, ladeMedium } from '../publisher/db.mjs';
import { ladeZugangMitOverlay, persistiereKanalZugang } from '../publisher/zugang.mjs';
import { erstelleDb } from './db.mjs';

const require = createRequire(import.meta.url);
const C = require('../cloud-automatik-logik.js');

const MAX_DAUER_MS = 300_000;
const SICHERHEIT_MS = 110_000;
const HAENGT_LAUF_MS = 15 * 60 * 1000;
const HAENGT_LAUF_TEXT = 'Vorheriger Lauf abgebrochen (Zeitlimit > 15 Min.)';

function warnung(liste, text) {
  if (liste.length < 40) liste.push(String(text).slice(0, 200));
}

function uhrMs(jetztMs) {
  return typeof jetztMs === 'function' ? jetztMs() : Date.now();
}

async function haengendeLaeufeHeilen(cloudDb, jetzt, trocken) {
  if (trocken || !cloudDb || typeof cloudDb.haengendeLaeufe !== 'function' || typeof cloudDb.laufAktualisieren !== 'function') {
    return;
  }
  try {
    const grenze = new Date(jetzt.getTime() - HAENGT_LAUF_MS).toISOString();
    const alt = await cloudDb.haengendeLaeufe(grenze);
    for (const zeile of alt || []) {
      if (!zeile || !zeile.id) continue;
      await cloudDb.laufAktualisieren(zeile.id, {
        status: 'warnung',
        bericht: { warnungen: [HAENGT_LAUF_TEXT] },
      });
    }
  } catch {
    /* ältere Schemas und Mocks ohne Lauf-Heilung bleiben unberührt */
  }
}

async function laufStarten(cloudDb, teil, heute, trocken) {
  if (trocken || !cloudDb.laufSchreiben) return null;
  try {
    const start = await cloudDb.laufSchreiben({
      art: teil,
      status: 'laeuft',
      bericht: { laeuft: true, heute },
    });
    return start && start.id ? start.id : null;
  } catch {
    return null;
  }
}

async function laufBeenden(cloudDb, laufId, teil, bericht, trocken) {
  if (trocken) return;
  const zeile = {
    art: teil,
    status: (bericht.fehler || bericht.zeitlimit_erreicht) ? 'warnung' : 'ok',
    bericht: C.laufBerichtSauber(bericht),
  };
  if (laufId && cloudDb.laufAktualisieren) {
    try {
      const ok = await cloudDb.laufAktualisieren(laufId, zeile);
      if (ok) return;
    } catch { /* ohne 0034 bleibt nur der Insert */ }
  }
  if (cloudDb.laufSchreiben) await cloudDb.laufSchreiben(zeile);
}

export async function cloudLauf({
  env = process.env,
  fetchFn = fetch,
  jetzt = new Date(),
  teil = 'alles',
  db,
  zugang,
  publisherDbInstanz,
  deadlineMs,
  jetztMs,
  maxDauerMs = MAX_DAUER_MS,
  sicherheitMs = SICHERHEIT_MS,
} = {}) {
  const trocken = env.CLOUD_AUTOMATIK_TROCKEN === 'ja' || env.POSTING_TROCKEN === 'ja';
  const heute = C.berlinTag(jetzt);
  const bericht = {
    heute,
    deckung_heute: null,
    briefe_angelegt: 0,
    briefe_offen: 0,
    gesendet: 0,
    uebersprungen: 0,
    aufgaben: 0,
    fehler: 0,
    trocken: 0,
    wartend_aus: 0,
    zeitlimit_erreicht: false,
    warnungen: [],
    plattformen: [],
    stand: 0,
  };

  const eigeneDb = db || null;
  let token = '';
  if (!eigeneDb) {
    if (!env.POSTING_URL && !env.SUPABASE_URL) throw new Error('POSTING_URL fehlt');
    if (!env.POSTING_ANON_KEY && !env.SUPABASE_ANON_KEY) throw new Error('POSTING_ANON_KEY fehlt');
    if (!env.POSTING_EMAIL) throw new Error('POSTING_EMAIL fehlt');
    if (!env.POSTING_PASSWORT) throw new Error('POSTING_PASSWORT fehlt');
    token = await anmelden({
      basis: env.POSTING_URL || env.SUPABASE_URL,
      anonKey: env.POSTING_ANON_KEY || env.SUPABASE_ANON_KEY,
      email: env.POSTING_EMAIL,
      passwort: env.POSTING_PASSWORT,
      fetchFn,
    });
  }
  const basis = env.POSTING_URL || env.SUPABASE_URL;
  const anon = env.POSTING_ANON_KEY || env.SUPABASE_ANON_KEY;
  const cloudDb = eigeneDb || erstelleDb({ basis, token, anonKey: anon, fetchFn });
  const geheim = zugang || await ladeZugangMitOverlay(env);
  if (geheim.fehler) warnung(bericht.warnungen, geheim.fehler);

  const startMs = uhrMs(jetztMs);
  const dauer = Number.isFinite(Number(maxDauerMs)) ? Number(maxDauerMs) : MAX_DAUER_MS;
  const marge = Number.isFinite(Number(sicherheitMs)) ? Number(sicherheitMs) : SICHERHEIT_MS;
  const frist = deadlineMs != null && Number.isFinite(Number(deadlineMs)) ? Number(deadlineMs) : startMs + dauer;

  bericht.stand = cloudDb.stand ? await cloudDb.stand() : 0;
  const kanaele = await cloudDb.kanaele();
  const von = C.slotIso(C.plusTage(heute, -1), '00:00') || new Date(jetzt.getTime() - 86400000).toISOString();
  const geladen = await cloudDb.beitraege(von);
  const beitraege = geladen.zeilen || [];
  bericht.deckung_heute = C.deckungFuerTag(kanaele, beitraege, heute);
  bericht.plattformen = C.plattformBereitschaft(kanaele, geheim.kanaele).map((p) => ({
    code: p.code, name: p.name, kanaele: p.kanaele, schnittstelle: p.schnittstelle,
    manuell: p.manuell, zugang: p.zugang, fehlt: p.fehlt,
  }));

  await haengendeLaeufeHeilen(cloudDb, jetzt, trocken);
  const laufId = await laufStarten(cloudDb, teil, heute, trocken);
  try {
    if (teil === 'alles' || teil === 'dispatch') {
      const faellig = beitraege.filter((b) => C.darfSenden(b, jetzt).ok);
      const gesperrt = beitraege.filter((b) => {
        const wenn = new Date(b.geplant_fuer);
        return b.freigabe !== 'freigegeben' && !Number.isNaN(wenn.getTime()) && wenn <= jetzt && b.status === 'entwurf';
      });
      if (gesperrt.length) {
        warnung(bericht.warnungen, gesperrt.length + ' fällige Entwürfe ohne Freigabe bleiben liegen.');
      }
      const pubDb = publisherDbInstanz || publisherDb({ basis, token, anonKey: anon, fetchFn });
      const io = {
        sende: fetchFn,
        ladeMedium: (medium) => ladeMedium(medium, { basis, token, anonKey: anon, fetchFn }),
        speichereKanalZugang: (schluessel, felder) => persistiereKanalZugang({ env, schluessel, felder }),
      };
      try {
        const pub = await publisherLauf({
          db: pubDb, zugang: geheim, jetzt, trocken, io,
          deadlineMs: frist, jetztMs, sicherheitMs: marge,
        });
        bericht.gesendet += pub.gesendet;
        bericht.uebersprungen += pub.uebersprungen;
        bericht.fehler += pub.fehler;
        bericht.trocken += pub.trocken;
        bericht.wartend_aus += pub.wartend_aus || 0;
        if (pub.zeitlimit_erreicht) {
          bericht.zeitlimit_erreicht = true;
          warnung(bericht.warnungen, 'Zeitlimit erreicht: keine weiteren Beiträge belegt.');
        }
      } catch (e) {
        bericht.fehler += 1;
        warnung(bericht.warnungen, 'Dispatch: ' + ((e && e.message) || 'Fehler'));
      }
      const manuell = beitraege.filter((b) => b.status === 'manuell' && b.freigabe === 'freigegeben');
      bericht.aufgaben = manuell.length;
      if (!faellig.length && !bericht.gesendet && !bericht.uebersprungen) {
        /* nichts Fälliges, kein Fehler */
      }
    }

    if (teil === 'alles' || teil === 'deckung') {
      const plan = C.fehlendeSlots(kanaele, beitraege, heute, { tage: C.TAGE, max: C.MAX_BRIEFE });
      bericht.briefe_offen = plan.fehlend.length;
      for (const slot of plan.anlegen) {
        if ((frist - uhrMs(jetztMs)) < marge) {
          bericht.zeitlimit_erreicht = true;
          warnung(bericht.warnungen, 'Zeitlimit erreicht: weitere Slot-Briefe bleiben für den nächsten Lauf.');
          break;
        }
        if (trocken) {
          bericht.trocken += 1;
          continue;
        }
        try {
          const zeile = C.briefZeile(slot.kanal, slot.tag, geladen.hatPipeline);
          const neu = await cloudDb.briefAnlegen(zeile);
          if (neu && neu.id) {
            bericht.briefe_angelegt += 1;
            beitraege.push(neu);
            if (cloudDb.slotMerken) {
              await cloudDb.slotMerken({
                kanal_id: slot.kanal.id,
                tag: slot.tag,
                beitrag_id: neu.id,
                stand: 'brief',
                sprache: C.spracheFuer(slot.kanal.marke),
              });
            }
          }
        } catch (e) {
          bericht.fehler += 1;
          warnung(bericht.warnungen, 'Slot ' + slot.kanal.handle + ' ' + slot.tag + ': ' + ((e && e.message) || 'Fehler'));
        }
      }
      if (plan.rest) warnung(bericht.warnungen, plan.rest + ' weitere Lücken bleiben für den nächsten Lauf.');
      bericht.deckung_heute = C.deckungFuerTag(kanaele, beitraege, heute);
    }
  } catch (e) {
    bericht.fehler += 1;
    warnung(bericht.warnungen, (e && e.message) || 'Lauf abgebrochen');
    await laufBeenden(cloudDb, laufId, teil, bericht, trocken);
    throw e;
  }

  await laufBeenden(cloudDb, laufId, teil, bericht, trocken);
  return bericht;
}

export function berichtszeile(bericht) {
  const zeit = bericht.zeitlimit_erreicht ? ', zeitlimit' : '';
  return `briefe ${bericht.briefe_angelegt}, gesendet ${bericht.gesendet}, übersprungen ${bericht.uebersprungen}, aufgaben ${bericht.aufgaben}, fehler ${bericht.fehler}, trocken ${bericht.trocken}${zeit}`;
}

export { MAX_DAUER_MS, SICHERHEIT_MS };
