/* Read-only Export für Content-Bots. GET only. Kein service_role, keine Writes. */
import crypto from 'node:crypto';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const R = require('../revision-logik.js');

const MIN_TOKEN = 32;
const STANDARD_URL = '';

function kopfWert(headers, name) {
  if (!headers) return '';
  if (typeof headers.get === 'function') return headers.get(name) || '';
  const direkt = headers[name] || headers[name.toLowerCase()];
  return Array.isArray(direkt) ? direkt[0] : (direkt || '');
}

function tokenAus(headers) {
  const kopf = String(kopfWert(headers, 'authorization') || '');
  if (kopf.toLowerCase().startsWith('bearer ')) return kopf.slice(7).trim();
  return String(kopfWert(headers, 'x-bot-upload-token') || '').trim();
}

function gleich(a, b) {
  const ha = crypto.createHash('sha256').update(String(a || ''), 'utf8').digest();
  const hb = crypto.createHash('sha256').update(String(b || ''), 'utf8').digest();
  return crypto.timingSafeEqual(ha, hb);
}

function sollToken(env) {
  const e = env || {};
  const revision = String(e.BOT_REVISION_TOKEN || '').trim();
  if (revision.length >= MIN_TOKEN) return revision;
  const upload = String(e.BOT_MEDIA_UPLOAD_TOKEN || '').trim();
  if (upload.length >= MIN_TOKEN) return upload;
  return '';
}

export function zugangPruefen(req, env) {
  const soll = sollToken(env);
  if (!soll) return { ok: false, status: 503, fehler: 'nicht eingerichtet' };
  const gegeben = tokenAus(req && (req.headers || req));
  if (!gegeben || !gleich(gegeben, soll)) return { ok: false, status: 401, fehler: 'kein Zugang' };
  return { ok: true };
}

function queryVon(req) {
  if (req && req.query && typeof req.query === 'object') return req.query;
  const roh = (req && req.url) || '/api/bot-revisionen';
  const url = new URL(roh, 'https://localhost');
  return Object.fromEntries(url.searchParams.entries());
}

async function jsonLesen(res) {
  const text = await res.text();
  if (!text) return null;
  try { return JSON.parse(text); } catch { return null; }
}

async function anmelden(env, fetchFn) {
  const url = String(env.POSTING_URL || env.SUPABASE_URL || STANDARD_URL).replace(/\/$/, '');
  const anon = String(env.POSTING_ANON_KEY || env.SUPABASE_ANON_KEY || '').trim();
  const email = String(env.POSTING_EMAIL || '').trim();
  const passwort = String(env.POSTING_PASSWORT || '');
  if (!anon || !email || !passwort) return { ok: false, status: 503, fehler: 'nicht eingerichtet' };
  const res = await fetchFn(url + '/auth/v1/token?grant_type=password', {
    method: 'POST',
    headers: { apikey: anon, 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ email, password: passwort }),
  });
  if (!res.ok) return { ok: false, status: 503, fehler: 'Anmeldung fehlgeschlagen' };
  const json = await jsonLesen(res);
  if (!json || !json.access_token) return { ok: false, status: 503, fehler: 'Anmeldung ohne Token' };
  return { ok: true, url, anon, token: json.access_token };
}

async function restGet(fetchFn, sb, pfad) {
  const res = await fetchFn(sb.url + '/rest/v1' + pfad, {
    method: 'GET',
    headers: {
      apikey: sb.anon,
      Authorization: 'Bearer ' + sb.token,
      Accept: 'application/json',
    },
  });
  if (!res.ok) {
    const fehler = new Error('Lesen fehlgeschlagen');
    fehler.status = res.status;
    throw fehler;
  }
  const daten = await jsonLesen(res);
  return Array.isArray(daten) ? daten : [];
}

export async function antwortFuer(req, env, fetchFn = fetch, now = () => new Date()) {
  const method = String((req && req.method) || 'GET').toUpperCase();
  if (method !== 'GET') {
    return { status: 405, headers: { Allow: 'GET' }, body: { fehler: 'nur GET' } };
  }
  const zugang = zugangPruefen(req, env);
  if (!zugang.ok) return { status: zugang.status, body: { fehler: zugang.fehler } };

  const q = queryVon(req);
  const markeRoh = q.marke == null ? '' : String(q.marke);
  if (markeRoh && !R.markeGueltig(markeRoh)) {
    return { status: 400, body: { fehler: 'marke ist brand-a, brand-b oder brand-c' } };
  }
  const bereichRoh = String(q.bereich || 'ueberarbeitung').toLowerCase();
  if (!R.BEREICHE.includes(bereichRoh)) {
    return { status: 400, body: { fehler: 'bereich ist ueberarbeitung, offen, freigegeben, geplant oder alle' } };
  }
  const marke = R.markeNorm(markeRoh);

  const login = await anmelden(env || {}, fetchFn);
  if (!login.ok) return { status: login.status, body: { fehler: login.fehler } };

  try {
    const kanaele = await restGet(fetchFn, login,
      '/posting_kanaele?select=id,schluessel,marke,plattform,plattform_code,handle&order=id.asc');
    let beitraege;
    try {
      beitraege = await restGet(fetchFn, login,
        '/posting_beitraege?select=id,kanal_id,marke,plattform_code,geplant_fuer,status,freigabe,titel,text,medien,zusatz,pipeline,format,sprache,qc_notiz,aenderung_notiz&order=geplant_fuer.asc&limit=2000');
    } catch (e) {
      if (e.status !== 400) throw e;
      beitraege = await restGet(fetchFn, login,
        '/posting_beitraege?select=id,kanal_id,marke,plattform_code,geplant_fuer,status,freigabe,titel,text,medien,zusatz&order=geplant_fuer.asc&limit=2000');
    }
    const kpis = R.brandKpis(beitraege);
    const eintraege = R.revisionListe(beitraege, kanaele, { bereich: bereichRoh, marke });
    return {
      status: 200,
      body: {
        ok: true,
        stand: now().toISOString(),
        bereich: bereichRoh,
        marke: marke || '',
        anzahl: eintraege.length,
        kpis,
        eintraege,
      },
    };
  } catch (e) {
    return { status: 502, body: { fehler: 'Beiträge konnten nicht gelesen werden' } };
  }
}

function jsonAntwort(res, status, body, extra) {
  const headers = {
    'Cache-Control': 'no-store',
    'Content-Type': 'application/json',
    'X-Content-Type-Options': 'nosniff',
    ...(extra || {}),
  };
  if (status === 405) headers.Allow = 'GET';
  if (res && typeof res.status === 'function') {
    for (const [k, v] of Object.entries(headers)) res.setHeader(k, v);
    return res.status(status).json(body);
  }
  return new Response(JSON.stringify(body), { status, headers });
}

export default async function handler(req, res) {
  const ergebnis = await antwortFuer(req, process.env);
  return jsonAntwort(res, ergebnis.status, ergebnis.body, ergebnis.headers);
}

export { gleich, sollToken, jsonAntwort };
