/* Gemeinsame Helfer für den X-OAuth-2.0-Connect. Keine Tokens, Codes oder Secrets loggen. */
import crypto from 'node:crypto';
import { persistiereKanalZugang } from '../../publisher/zugang.mjs';

export const X_AUTH_URL = 'https://x.com/i/oauth2/authorize';
export const X_TOKEN_URL = 'https://api.x.com/2/oauth2/token';
export const X_ME_URL = 'https://api.x.com/2/users/me';
export const X_STANDARD_REDIRECT = 'https://content-factory.example/api/auth/callback';
export const X_STANDARD_KANAL = 'brand-a|x|brand-a';
export const X_SCOPES = 'tweet.read tweet.write users.read offline.access media.write';
export const COOKIE_NAME = 'x_oauth';
const COOKIE_MAX_S = 600;
const KANAL_OK = /^(brand-a|brand-b|brand-c)\|x\|[a-z0-9._-]+$/;

export function redirectUri(env) {
  const wert = String((env && env.X_REDIRECT_URI) || '').trim();
  return wert || X_STANDARD_REDIRECT;
}

export function kanalAus(wert) {
  const s = String(wert || '').trim();
  return KANAL_OK.test(s) ? s : X_STANDARD_KANAL;
}

export function kopfWert(headers, name) {
  if (!headers) return '';
  if (typeof headers.get === 'function') return headers.get(name) || '';
  const direkt = headers[name] || headers[name.toLowerCase()];
  return Array.isArray(direkt) ? direkt[0] : (direkt || '');
}

export function urlVon(req, fallback) {
  const roh = (req && (req.url || req.originalUrl)) || fallback || '/';
  return new URL(roh, 'https://localhost');
}

export function cookieAus(req, name) {
  const roh = String(kopfWert(req && (req.headers || req), 'cookie') || '');
  for (const teil of roh.split(';')) {
    const i = teil.indexOf('=');
    if (i < 0) continue;
    const k = teil.slice(0, i).trim();
    if (k === name) return decodeURIComponent(teil.slice(i + 1).trim());
  }
  return '';
}

function b64url(buf) {
  return Buffer.from(buf).toString('base64url');
}

export function pkcePaar() {
  const verifier = b64url(crypto.randomBytes(32));
  const challenge = b64url(crypto.createHash('sha256').update(verifier).digest());
  const state = b64url(crypto.randomBytes(16));
  return { verifier, challenge, state };
}

function cookieGeheim(env) {
  return String((env && (env.X_OAUTH_COOKIE_SECRET || env.X_CLIENT_SECRET || env.X_OAUTH_START_TOKEN)) || '').trim();
}

export function cookieSchreiben(nutz, env) {
  const geheim = cookieGeheim(env);
  if (!geheim) return '';
  const payload = b64url(JSON.stringify(nutz));
  const mac = crypto.createHmac('sha256', geheim).update(payload).digest('base64url');
  return payload + '.' + mac;
}

export function cookieLesen(wert, env) {
  const geheim = cookieGeheim(env);
  if (!geheim || !wert || !wert.includes('.')) return null;
  const i = wert.lastIndexOf('.');
  const payload = wert.slice(0, i);
  const mac = wert.slice(i + 1);
  const soll = crypto.createHmac('sha256', geheim).update(payload).digest('base64url');
  const a = Buffer.from(mac);
  const b = Buffer.from(soll);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const json = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (!json || typeof json !== 'object') return null;
    if (!json.s || !json.v || !json.t) return null;
    if (Date.now() - Number(json.t) > COOKIE_MAX_S * 1000) return null;
    return json;
  } catch {
    return null;
  }
}

export function cookieKopf(wert, loeschen) {
  const teile = [
    COOKIE_NAME + '=' + (loeschen ? '' : encodeURIComponent(wert)),
    'Path=/api/auth',
    'HttpOnly',
    'Secure',
    'SameSite=Lax',
    'Max-Age=' + (loeschen ? '0' : String(COOKIE_MAX_S)),
  ];
  return teile.join('; ');
}

export function startErlaubt(req, env) {
  const soll = String((env && env.X_OAUTH_START_TOKEN) || '').trim();
  if (!soll) return { ok: false, status: 503, fehler: 'X-OAuth ist nicht eingerichtet' };
  const url = urlVon(req, '/api/auth/start');
  const gegeben = String(url.searchParams.get('start') || kopfWert(req && (req.headers || req), 'x-oauth-start') || '').trim();
  const a = Buffer.from(gegeben);
  const b = Buffer.from(soll);
  if (!gegeben || a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return { ok: false, status: 401, fehler: 'kein Zugang' };
  }
  return { ok: true };
}

export function authorizeUrl({ env, challenge, state }) {
  const clientId = String((env && env.X_CLIENT_ID) || '').trim();
  const q = new URLSearchParams({
    response_type: 'code',
    client_id: clientId,
    redirect_uri: redirectUri(env),
    scope: X_SCOPES,
    state,
    code_challenge: challenge,
    code_challenge_method: 'S256',
  });
  return X_AUTH_URL + '?' + q.toString();
}

function ohneGeheim(text, werte) {
  let s = String(text || '');
  for (const w of werte || []) {
    if (typeof w === 'string' && w.length >= 6) s = s.split(w).join('[entfernt]');
  }
  return s.replace(/\s+/g, ' ').trim().slice(0, 160);
}

export async function tauscheCode({ env, code, verifier, fetchFn = fetch }) {
  const clientId = String((env && env.X_CLIENT_ID) || '').trim();
  const clientSecret = String((env && env.X_CLIENT_SECRET) || '').trim();
  const geheim = [code, verifier, clientSecret, clientId].filter(Boolean);
  if (!clientId) return { ok: false, grund: 'X_CLIENT_ID fehlt' };
  const form = new URLSearchParams({
    grant_type: 'authorization_code',
    code,
    redirect_uri: redirectUri(env),
    code_verifier: verifier,
  });
  const headers = {
    'Content-Type': 'application/x-www-form-urlencoded',
    Accept: 'application/json',
  };
  if (clientSecret) {
    headers.Authorization = 'Basic ' + Buffer.from(clientId + ':' + clientSecret).toString('base64');
  } else {
    form.set('client_id', clientId);
  }
  let res;
  try {
    res = await fetchFn(X_TOKEN_URL, { method: 'POST', headers, body: form.toString() });
  } catch {
    return { ok: false, grund: 'X-Token-Tausch fehlgeschlagen' };
  }
  let json = {};
  try { json = await res.json(); } catch { json = {}; }
  const access = json && typeof json.access_token === 'string' ? json.access_token.trim() : '';
  const refresh = json && typeof json.refresh_token === 'string' ? json.refresh_token.trim() : '';
  if (!res.ok || !access) {
    const extra = ohneGeheim(
      (json && (json.error_description || json.error || json.message)) || '',
      [...geheim, access, refresh],
    );
    return { ok: false, grund: 'HTTP ' + ((res && res.status) || 0) + (extra ? ': ' + extra : '') };
  }
  const expiresIn = Number(json.expires_in);
  const expires_at = new Date(Date.now() + (Number.isFinite(expiresIn) && expiresIn > 0 ? expiresIn : 7200) * 1000).toISOString();
  return {
    ok: true,
    token: access,
    refresh_token: refresh,
    expires_at,
    expires_in: Number.isFinite(expiresIn) ? expiresIn : 7200,
    scope: typeof json.scope === 'string' ? json.scope : '',
  };
}

export async function kontoName(token, fetchFn = fetch) {
  if (!token) return '';
  try {
    const res = await fetchFn(X_ME_URL + '?user.fields=username', {
      headers: { Authorization: 'Bearer ' + token, Accept: 'application/json' },
    });
    const json = await res.json().catch(() => ({}));
    return json && json.data && typeof json.data.username === 'string' ? json.data.username : '';
  } catch {
    return '';
  }
}

export async function tokensSpeichern({ env, schluessel, tokens, persistFn = persistiereKanalZugang }) {
  try {
    return await persistFn({
      env,
      schluessel,
      felder: {
        token: tokens.token,
        refresh_token: tokens.refresh_token,
        expires_at: tokens.expires_at,
        client_id: String((env && env.X_CLIENT_ID) || '').trim(),
        client_secret: String((env && env.X_CLIENT_SECRET) || '').trim(),
      },
    });
  } catch {
    return { ok: false, grund: 'Speichern fehlgeschlagen' };
  }
}

function escapeHtml(wert) {
  return String(wert || '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function ergebnisHtml({ ok, fehler, kanal, tokens, gespeichert, username }) {
  const titel = ok ? 'X verbunden' : 'X-Anmeldung fehlgeschlagen';
  const zeilen = [];
  if (!ok) {
    zeilen.push('<p>' + escapeHtml(fehler || 'Unbekannter Fehler') + '</p>');
  } else {
    zeilen.push('<p>Kanal <code>' + escapeHtml(kanal) + '</code>'
      + (username ? ', Konto @' + escapeHtml(username) : '')
      + '. Access-Token gilt etwa zwei Stunden, der Refresh-Token rotiert bei jeder Erneuerung.</p>');
    if (gespeichert && gespeichert.ok) {
      zeilen.push('<p>Die Tokens liegen im Publisher-Speicher (' + escapeHtml(gespeichert.ziel || 'ok') + ').</p>');
    } else {
      zeilen.push('<p>Automatisches Speichern war nicht möglich'
        + (gespeichert && gespeichert.grund ? ' (' + escapeHtml(gespeichert.grund) + ')' : '')
        + '. Die Werte jetzt in die Zugangsdatei bzw. <code>POSTING_ZUGANG_JSON</code> übernehmen.</p>');
    }
    const block = {
      token: tokens.token,
      refresh_token: tokens.refresh_token || '',
      expires_at: tokens.expires_at,
      client_id: tokens.client_id || '',
      client_secret: tokens.client_secret ? '(unverändert, aus der Umgebung)' : '',
    };
    zeilen.push('<p>Einmalige Anzeige, nicht neu laden. Danach die Seite schließen.</p>');
    zeilen.push('<pre>' + escapeHtml(JSON.stringify(block, null, 2)) + '</pre>');
  }
  return '<!doctype html><html lang="de"><head><meta charset="utf-8"><meta name="robots" content="no-store">'
    + '<title>' + escapeHtml(titel) + '</title>'
    + '<style>body{font-family:sans-serif;max-width:42rem;margin:2rem auto;padding:0 1rem;line-height:1.45}'
    + 'pre{white-space:pre-wrap;word-break:break-all;background:#f4f4f4;padding:1rem}</style></head><body>'
    + '<h1>' + escapeHtml(titel) + '</h1>' + zeilen.join('') + '</body></html>';
}

export function willJson(req) {
  const accept = String(kopfWert(req && (req.headers || req), 'accept') || '').toLowerCase();
  return accept.includes('application/json') && !accept.includes('text/html');
}

export function sende(res, { status, headers, body, html }) {
  const kopf = {
    'Cache-Control': 'no-store',
    'Referrer-Policy': 'no-referrer',
    ...(headers || {}),
  };
  if (html) kopf['Content-Type'] = 'text/html; charset=utf-8';
  else if (!kopf['Content-Type']) kopf['Content-Type'] = 'application/json';
  if (res && typeof res.status === 'function') {
    for (const [k, v] of Object.entries(kopf)) res.setHeader(k, v);
    if (status >= 300 && status < 400) return res.status(status).end();
    if (html) return res.status(status).send(body);
    return res.status(status).json(body);
  }
  if (status >= 300 && status < 400) return new Response(null, { status, headers: kopf });
  return new Response(html ? body : JSON.stringify(body), { status, headers: kopf });
}
