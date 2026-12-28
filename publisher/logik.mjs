/* Ein Lauf: freigegebene, fällige Beiträge belegen und senden.
   Ohne Zugangsdaten, ohne Anschluss „Bereit“ oder ohne Freigabe wird nichts gesendet. */
import { createRequire } from 'node:module';
import { adapterFuer } from './adapter.mjs';

const require = createRequire(import.meta.url);
const { gehtAnPublisher, sauber } = require('../posting-logik.js');

const MAX = 10;
const HANGT_MS = 15 * 60 * 1000;
const SICHERHEIT_MS = 110_000;
const SCHON_DRAUSSEN = 'Bereits mit extern_id vorhanden – kein erneuter Versand';
const HAENGT_TEXT = 'Zeitüberschreitung: Lauf nach 15 Minuten abgebrochen. Vor einem erneuten Versuch den Live-Status auf der Plattform prüfen, sonst droht ein Doppel-Post.';

function uhrMs(jetztMs) {
  return typeof jetztMs === 'function' ? jetztMs() : Date.now();
}

function zeitReicht(deadlineMs, sicherheitMs, jetztMs) {
  if (deadlineMs == null || !Number.isFinite(Number(deadlineMs))) return true;
  return (Number(deadlineMs) - uhrMs(jetztMs)) >= sicherheitMs;
}

export function waehle(zeilen, { zugang, jetzt }) {
  const senden = [];
  const ueberspringen = [];
  for (const row of zeilen || []) {
    if (!row || row.status !== 'freigegeben' || row.freigabe !== 'freigegeben') continue;
    const wenn = new Date(row.geplant_fuer);
    if (Number.isNaN(wenn.getTime()) || wenn > jetzt) continue;
    const kanal = row.posting_kanaele || row.kanal || {};
    const basis = {
      id: row.id,
      schluessel: kanal.schluessel || '',
      plattform_code: row.plattform_code,
      text: row.text || '',
      titel: row.titel || '',
      medien: Array.isArray(row.medien) ? row.medien : [],
      zusatz: row.zusatz && typeof row.zusatz === 'object' && !Array.isArray(row.zusatz) ? row.zusatz : {},
      ergebnis: row.ergebnis || '',
      geplant_fuer: row.geplant_fuer || '',
      extern_id: row.extern_id || '',
    };
    if (String(row.extern_id || '').trim()) {
      ueberspringen.push({ ...basis, grund: SCHON_DRAUSSEN });
      continue;
    }
    if (!gehtAnPublisher(kanal) || kanal.anschluss !== 'bereit') {
      ueberspringen.push({
        ...basis,
        grund: kanal.anschluss !== 'bereit'
          ? 'Kanal ist nicht auf Bereit. Nichts gesendet.'
          : 'Kanal ist nicht für die Schnittstelle freigeschaltet. Nichts gesendet.',
      });
      continue;
    }
    const adapter = adapterFuer(row.plattform_code);
    const geheim = (zugang && zugang.kanaele && zugang.kanaele[kanal.schluessel]) || null;
    if (!adapter.kannSenden || !adapter.bereit(geheim)) {
      ueberspringen.push({ ...basis, grund: adapter.grund || 'Adapter aus: keine Zugangsdaten. Nichts gesendet.' });
      continue;
    }
    const pruefung = adapter.pruefe(basis, geheim);
    if (!pruefung.ok) {
      ueberspringen.push({ ...basis, grund: pruefung.grund });
      continue;
    }
    senden.push({ ...basis, adapter });
  }
  return { senden: senden.slice(0, MAX), ueberspringen };
}

export async function lauf({
  db, zugang, jetzt = new Date(), trocken = false, io, max = MAX,
  deadlineMs, jetztMs, sicherheitMs = SICHERHEIT_MS,
} = {}) {
  const bericht = { gesendet: 0, uebersprungen: 0, fehler: 0, trocken: 0, wartend_aus: 0, zeitlimit_erreicht: false };
  const geheimnisse = (zugang && zugang.geheimnisse) || [];
  const grenze = new Date(jetzt.getTime() - HANGT_MS).toISOString();
  const marge = Number.isFinite(Number(sicherheitMs)) ? Number(sicherheitMs) : SICHERHEIT_MS;
  if (!trocken && db.haengende) {
    const alt = await db.haengende(grenze);
    for (const altBeitrag of alt || []) {
      const ok = await db.abschliessen(altBeitrag.id, {
        status: 'fehlgeschlagen',
        ergebnis: sauber(HAENGT_TEXT, geheimnisse),
      });
      if (ok) bericht.fehler += 1;
    }
  }
  if (db.wartendAus) {
    try {
      bericht.wartend_aus = Number(await db.wartendAus(jetzt.toISOString())) || 0;
    } catch {
      bericht.wartend_aus = 0;
    }
    bericht.uebersprungen += bericht.wartend_aus;
  }
  const zeilen = await db.faellige(jetzt.toISOString());
  const plan = waehle(zeilen, { zugang, jetzt });
  for (const post of plan.senden.slice(0, max)) {
    if (!zeitReicht(deadlineMs, marge, jetztMs)) {
      bericht.zeitlimit_erreicht = true;
      break;
    }
    if (trocken) {
      bericht.trocken += 1;
      continue;
    }
    if (String(post.extern_id || '').trim()) {
      bericht.uebersprungen += 1;
      if (db.merken) await db.merken(post.id, sauber(SCHON_DRAUSSEN, geheimnisse));
      continue;
    }
    const belegt = await db.belegen(post.id);
    if (!belegt) continue;
    try {
      const antwort = await post.adapter.veroeffentlichen(post, zugang.kanaele[post.schluessel], io);
      if (antwort && antwort.ok && antwort.extern_id) {
        await db.abschliessen(post.id, { status: 'veroeffentlicht', extern_id: String(antwort.extern_id).slice(0, 200), ergebnis: 'Veröffentlicht' });
        bericht.gesendet += 1;
      } else {
        await db.abschliessen(post.id, {
          status: 'fehlgeschlagen',
          ergebnis: sauber((antwort && antwort.grund) || 'Unbekannter Fehler', geheimnisse),
        });
        bericht.fehler += 1;
      }
    } catch (e) {
      await db.abschliessen(post.id, {
        status: 'fehlgeschlagen',
        ergebnis: sauber(e && e.message ? e.message : 'Fehler', geheimnisse),
      });
      bericht.fehler += 1;
    }
  }
  for (const post of plan.ueberspringen) {
    bericht.uebersprungen += 1;
    if (!trocken && post.grund && !post.ergebnis && db.merken) {
      await db.merken(post.id, sauber(post.grund, geheimnisse));
    }
  }
  return bericht;
}

export function berichtszeile(bericht) {
  const zeit = bericht.zeitlimit_erreicht ? ', zeitlimit' : '';
  const wartend = bericht.wartend_aus ? `, wartend_aus ${bericht.wartend_aus}` : '';
  return `gesendet ${bericht.gesendet}, übersprungen ${bericht.uebersprungen}, fehler ${bericht.fehler}, trocken ${bericht.trocken}${wartend}${zeit}`;
}

export { SCHON_DRAUSSEN, HAENGT_TEXT, SICHERHEIT_MS };
