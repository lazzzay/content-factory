/* Vercel Cron und manueller Aufruf. GET kommt vom Cron, POST mit demselben Geheimnis.
   Ohne CLOUD_AUTOMATIK_TOKEN oder CRON_SECRET antwortet der Endpunkt mit 503 und sendet nichts. */
import { cloudLauf, berichtszeile } from '../cloud-automatik/lauf.mjs';

function gleich(a, b) {
  const x = String(a || '');
  const y = String(b || '');
  let diff = x.length ^ y.length;
  for (let i = 0; i < Math.max(x.length, y.length); i++) diff |= (x.charCodeAt(i) || 0) ^ (y.charCodeAt(i) || 0);
  return diff === 0;
}

function kopfWert(headers, name) {
  if (!headers) return '';
  if (typeof headers.get === 'function') return headers.get(name) || '';
  const direkt = headers[name] || headers[name.toLowerCase()];
  return Array.isArray(direkt) ? direkt[0] : (direkt || '');
}

function tokenAus(headers) {
  const kopf = String(kopfWert(headers, 'authorization') || '');
  if (kopf.toLowerCase().startsWith('bearer ')) return kopf.slice(7).trim();
  return String(kopfWert(headers, 'x-cloud-automatik-token') || '').trim();
}

function erlaubt(req, env) {
  const soll = env.CLOUD_AUTOMATIK_TOKEN || env.CRON_SECRET || '';
  if (!soll) return { ok: false, status: 503, fehler: 'nicht eingerichtet' };
  const headers = req.headers || req;
  if (!gleich(tokenAus(headers), soll)) return { ok: false, status: 401, fehler: 'kein Zugang' };
  return { ok: true };
}

async function antwortFuer(req, env) {
  const method = req.method || 'GET';
  if (method !== 'GET' && method !== 'POST') {
    return { status: 405, body: { fehler: 'nur GET oder POST' } };
  }
  const zugang = erlaubt(req, env);
  if (!zugang.ok) return { status: zugang.status, body: { fehler: zugang.fehler } };
  const rohUrl = req.url || '/api/cloud-automatik';
  const url = new URL(rohUrl, 'https://localhost');
  const teil = url.searchParams.get('teil') || 'alles';
  if (!['alles', 'deckung', 'dispatch'].includes(teil)) {
    return { status: 400, body: { fehler: 'teil ist alles, deckung oder dispatch' } };
  }
  try {
    const bericht = await cloudLauf({ env, teil });
    return { status: 200, body: { ok: true, zeile: berichtszeile(bericht), bericht } };
  } catch (e) {
    return { status: 500, body: { fehler: String(e && e.message ? e.message : e).slice(0, 180) } };
  }
}

export default async function handler(req, res) {
  const ergebnis = await antwortFuer(req, process.env);
  if (res && typeof res.status === 'function') {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Type', 'application/json');
    return res.status(ergebnis.status).json(ergebnis.body);
  }
  return new Response(JSON.stringify(ergebnis.body), {
    status: ergebnis.status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });
}

export { erlaubt, gleich, antwortFuer };
