/* Startet den X-OAuth-2.0-Connect mit PKCE. Cookie hält state und code_verifier. */
import {
  cookieKopf, cookieSchreiben, kanalAus, pkcePaar, authorizeUrl, startErlaubt,
  sende, urlVon,
} from './oauth.mjs';

export async function antwortFuer(req, env) {
  const method = req.method || 'GET';
  if (method !== 'GET') return { status: 405, body: { fehler: 'nur GET' } };
  const zugang = startErlaubt(req, env);
  if (!zugang.ok) return { status: zugang.status, body: { fehler: zugang.fehler } };
  const clientId = String((env && env.X_CLIENT_ID) || '').trim();
  if (!clientId) return { status: 503, body: { fehler: 'X_CLIENT_ID fehlt' } };
  if (!cookieSchreiben({ s: 'x', v: 'x', t: Date.now() }, env)) {
    return { status: 503, body: { fehler: 'X-OAuth-Cookie-Geheimnis fehlt' } };
  }
  const url = urlVon(req, '/api/auth/start');
  const kanal = kanalAus(url.searchParams.get('kanal'));
  const paar = pkcePaar();
  const cookie = cookieSchreiben({ s: paar.state, v: paar.verifier, k: kanal, t: Date.now() }, env);
  return {
    status: 302,
    headers: {
      Location: authorizeUrl({ env, challenge: paar.challenge, state: paar.state }),
      'Set-Cookie': cookieKopf(cookie),
    },
    body: { ok: true },
  };
}

export default async function handler(req, res) {
  const ergebnis = await antwortFuer(req, process.env);
  return sende(res, ergebnis);
}
