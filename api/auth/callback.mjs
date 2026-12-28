/* Tauscht den X-Authorization-Code sofort gegen Tokens. Code gilt nur etwa 30 Sekunden. */
import {
  COOKIE_NAME, cookieAus, cookieKopf, cookieLesen, ergebnisHtml, kanalAus,
  kontoName, sende, tauscheCode, tokensSpeichern, urlVon, willJson,
} from './oauth.mjs';

function fertig(req, status, nutz, cookieLoeschen) {
  const headers = {};
  if (cookieLoeschen) headers['Set-Cookie'] = cookieKopf('', true);
  if (willJson(req)) {
    const body = nutz.ok
      ? {
        ok: true,
        kanal: nutz.kanal,
        username: nutz.username || '',
        gespeichert: !!(nutz.gespeichert && nutz.gespeichert.ok),
        speicher: (nutz.gespeichert && nutz.gespeichert.ziel) || '',
        token: nutz.tokens.token,
        refresh_token: nutz.tokens.refresh_token || '',
        expires_at: nutz.tokens.expires_at,
        hinweis: 'Einmalig speichern. Access-Token und Refresh-Token nicht loggen.',
      }
      : { ok: false, fehler: nutz.fehler };
    return { status, headers, body };
  }
  return {
    status,
    headers,
    html: true,
    body: ergebnisHtml(nutz),
  };
}

export async function antwortFuer(req, env, fetchFn = fetch, persistFn) {
  const method = req.method || 'GET';
  if (method !== 'GET') return { status: 405, body: { fehler: 'nur GET' } };
  const url = urlVon(req, '/api/auth/callback');
  const fehlerParam = String(url.searchParams.get('error') || '').trim();
  if (fehlerParam) {
    return fertig(req, 400, { ok: false, fehler: 'X hat die Anmeldung abgelehnt' }, true);
  }
  const code = String(url.searchParams.get('code') || '').trim();
  const state = String(url.searchParams.get('state') || '').trim();
  if (!code || !state) {
    return fertig(req, 400, { ok: false, fehler: 'code oder state fehlt' }, true);
  }
  const sitzung = cookieLesen(cookieAus(req, COOKIE_NAME), env);
  if (!sitzung) {
    return fertig(req, 400, { ok: false, fehler: 'OAuth-Sitzung fehlt oder ist abgelaufen' }, true);
  }
  if (sitzung.s !== state) {
    return fertig(req, 400, { ok: false, fehler: 'state passt nicht' }, true);
  }
  const tausch = await tauscheCode({ env, code, verifier: sitzung.v, fetchFn });
  if (!tausch.ok) {
    return fertig(req, 502, { ok: false, fehler: tausch.grund || 'X-Token-Tausch fehlgeschlagen' }, true);
  }
  const kanal = kanalAus(sitzung.k);
  const username = await kontoName(tausch.token, fetchFn);
  const gespeichert = await tokensSpeichern({
    env,
    schluessel: kanal,
    tokens: tausch,
    persistFn,
  });
  return fertig(req, 200, {
    ok: true,
    kanal,
    username,
    gespeichert,
    tokens: {
      token: tausch.token,
      refresh_token: tausch.refresh_token,
      expires_at: tausch.expires_at,
      client_id: String((env && env.X_CLIENT_ID) || '').trim(),
      client_secret: String((env && env.X_CLIENT_SECRET) || '').trim(),
    },
  }, true);
}

export default async function handler(req, res) {
  const ergebnis = await antwortFuer(req, process.env);
  return sende(res, ergebnis);
}
