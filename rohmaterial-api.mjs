/* Gemeinsame Auth- und Datenbankhelfer für die Rohmaterial-API.
   Login wie im CMS: Supabase-JWT, danach rpc/ist_mitglied. Kein service_role. */
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const L = require('./rohmaterial-logik.js');

const STANDARD_URL = '';
const STANDARD_ANON = '';

export function supabaseKonfig(env) {
  const e = env || {};
  return {
    url: String(e.POSTING_URL || e.SUPABASE_URL || STANDARD_URL).replace(/\/$/, ''),
    anon: String(e.POSTING_ANON_KEY || e.SUPABASE_ANON_KEY || STANDARD_ANON),
  };
}

export function kopfWert(headers, name) {
  if (!headers) return '';
  if (typeof headers.get === 'function') return headers.get(name) || '';
  const direkt = headers[name] || headers[name.toLowerCase()];
  return Array.isArray(direkt) ? direkt[0] : (direkt || '');
}

export function bearerAus(req) {
  const headers = req && (req.headers || req);
  const kopf = String(kopfWert(headers, 'authorization') || '');
  if (kopf.toLowerCase().startsWith('bearer ')) return kopf.slice(7).trim();
  return '';
}

export async function leseBody(req) {
  if (!req) return {};
  if (req.body && typeof req.body === 'object' && !Buffer.isBuffer(req.body)) return req.body;
  if (typeof req.json === 'function') {
    try { return await req.json(); } catch (e) { return {}; }
  }
  if (typeof req.body === 'string' && req.body) {
    try { return JSON.parse(req.body); } catch (e) { return {}; }
  }
  return {};
}

export function urlVon(req, fallback) {
  const roh = (req && (req.url || req.originalUrl)) || fallback || '/';
  return new URL(roh, 'https://localhost');
}

export async function pruefeMitglied({ req, env, fetchFn }) {
  const token = bearerAus(req);
  if (!token) return { ok: false, status: 401, fehler: 'Nicht angemeldet' };
  const sb = supabaseKonfig(env);
  const kopf = { apikey: sb.anon, Authorization: 'Bearer ' + token };
  const userRes = await fetchFn(sb.url + '/auth/v1/user', { headers: kopf });
  if (!userRes.ok) return { ok: false, status: 401, fehler: 'Nicht angemeldet' };
  const user = await userRes.json().catch(() => ({}));
  const mitgliedRes = await fetchFn(sb.url + '/rest/v1/rpc/ist_mitglied', {
    method: 'POST',
    headers: { ...kopf, 'Content-Type': 'application/json' },
    body: '{}',
  });
  if (!mitgliedRes.ok) return { ok: false, status: 403, fehler: 'Kein Zugang' };
  const darf = await mitgliedRes.json().catch(() => false);
  if (darf !== true) return { ok: false, status: 403, fehler: 'Für dieses Konto ist der Rohmaterial-Eingang nicht freigegeben' };
  return { ok: true, token, user };
}

export async function technikToken({ env, fetchFn }) {
  const e = env || {};
  const email = String(e.POSTING_EMAIL || '').trim();
  const passwort = String(e.POSTING_PASSWORT || '');
  if (!email || !passwort) return '';
  const sb = supabaseKonfig(e);
  const res = await fetchFn(sb.url + '/auth/v1/token?grant_type=password', {
    method: 'POST',
    headers: { apikey: sb.anon, 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password: passwort }),
  });
  if (!res.ok) return '';
  const daten = await res.json().catch(() => ({}));
  return daten.access_token || '';
}

export async function dbRuf({ env, fetchFn, token, pfad, method, body, prefer }) {
  const sb = supabaseKonfig(env);
  const headers = {
    apikey: sb.anon,
    Authorization: 'Bearer ' + token,
    Accept: 'application/json',
  };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (prefer) headers.Prefer = prefer;
  const res = await fetchFn(sb.url + '/rest/v1' + pfad, {
    method: method || 'GET',
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let daten = null;
  if (text) {
    try { daten = JSON.parse(text); } catch (e) { daten = text; }
  }
  return { res, daten };
}

export async function eintragSchreiben({ env, fetchFn, token, zeile }) {
  const vorhanden = await dbRuf({
    env, fetchFn, token,
    pfad: '/rohmaterial_eingang?blob_pathname=eq.' + encodeURIComponent(zeile.blob_pathname) + '&select=*',
  });
  if (vorhanden.res.ok && Array.isArray(vorhanden.daten) && vorhanden.daten[0]) {
    return { ok: true, zeile: vorhanden.daten[0], vorhanden: true };
  }
  if (vorhanden.res.status === 404 || (vorhanden.daten && vorhanden.daten.code === 'PGRST205')) {
    return { ok: false, status: 503, fehler: 'Migration 0029 fehlt noch' };
  }
  const geschrieben = await dbRuf({
    env, fetchFn, token,
    pfad: '/rohmaterial_eingang',
    method: 'POST',
    body: zeile,
    prefer: 'return=representation',
  });
  if (geschrieben.res.status === 409) {
    const nochmal = await dbRuf({
      env, fetchFn, token,
      pfad: '/rohmaterial_eingang?blob_pathname=eq.' + encodeURIComponent(zeile.blob_pathname) + '&select=*',
    });
    if (nochmal.res.ok && Array.isArray(nochmal.daten) && nochmal.daten[0]) {
      return { ok: true, zeile: nochmal.daten[0], vorhanden: true };
    }
  }
  if (!geschrieben.res.ok) {
    const msg = geschrieben.daten && geschrieben.daten.message ? geschrieben.daten.message : 'Eintrag fehlgeschlagen';
    const fehlt = geschrieben.res.status === 404 || /rohmaterial_eingang|PGRST205/i.test(String(msg));
    return { ok: false, status: fehlt ? 503 : geschrieben.res.status, fehler: fehlt ? 'Migration 0029 fehlt noch' : String(msg).slice(0, 180) };
  }
  const zeileNeu = Array.isArray(geschrieben.daten) ? geschrieben.daten[0] : geschrieben.daten;
  return { ok: true, zeile: zeileNeu, vorhanden: false };
}

export function jsonAntwort(res, status, body) {
  if (res && typeof res.status === 'function') {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Type', 'application/json');
    return res.status(status).json(body);
  }
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });
}

export { L };
