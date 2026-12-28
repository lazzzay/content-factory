import test from 'node:test';
import assert from 'node:assert/strict';
import { antwortFuer as startAntwort } from './start.mjs';
import { antwortFuer as callbackAntwort } from './callback.mjs';
import { cookieLesen, cookieSchreiben, COOKIE_NAME } from './oauth.mjs';

const ENV = {
  X_CLIENT_ID: 'x-client-id-test',
  X_CLIENT_SECRET: 'x-client-secret-test',
  X_OAUTH_START_TOKEN: 'start-geheim-token',
  X_REDIRECT_URI: 'https://content-factory.example/api/auth/callback',
};

function req({ url, cookie, accept, method } = {}) {
  return {
    method: method || 'GET',
    url: url || '/api/auth/callback',
    headers: {
      cookie: cookie || '',
      accept: accept || 'text/html',
    },
  };
}

test('Start ohne Token oder ohne Einrichtung bleibt zu', async () => {
  const ohne = await startAntwort(req({ url: '/api/auth/start' }), {});
  assert.equal(ohne.status, 503);
  const falsch = await startAntwort(req({ url: '/api/auth/start?start=nein' }), ENV);
  assert.equal(falsch.status, 401);
});

test('Start setzt PKCE-Cookie und leitet zu X weiter', async () => {
  const erg = await startAntwort(req({ url: '/api/auth/start?start=start-geheim-token' }), ENV);
  assert.equal(erg.status, 302);
  assert.match(erg.headers.Location, /^https:\/\/x\.com\/i\/oauth2\/authorize\?/);
  const ziel = new URL(erg.headers.Location);
  assert.equal(ziel.searchParams.get('client_id'), ENV.X_CLIENT_ID);
  assert.equal(ziel.searchParams.get('redirect_uri'), ENV.X_REDIRECT_URI);
  assert.equal(ziel.searchParams.get('code_challenge_method'), 'S256');
  assert.equal(ziel.searchParams.get('scope').includes('offline.access'), true);
  assert.match(erg.headers['Set-Cookie'], /HttpOnly/);
  assert.match(erg.headers['Set-Cookie'], /Secure/);
  assert.match(erg.headers['Set-Cookie'], /SameSite=Lax/);
  const cookie = decodeURIComponent(erg.headers['Set-Cookie'].split(';')[0].slice(COOKIE_NAME.length + 1));
  const sitzung = cookieLesen(cookie, ENV);
  assert.equal(sitzung.s, ziel.searchParams.get('state'));
  assert.equal(typeof sitzung.v, 'string');
  assert.equal(sitzung.v.length > 20, true);
});

test('Callback tauscht den Code sofort, prüft state und speichert Tokens', async () => {
  const verifier = 'verifier-wert-fuer-pkce-test-123456';
  const state = 'state-wert-1';
  const cookie = cookieSchreiben({ s: state, v: verifier, k: 'brand-a|x|brand-a', t: Date.now() }, ENV);
  const aufrufe = [];
  const gespeichert = [];
  const erg = await callbackAntwort(
    req({
      url: '/api/auth/callback?code=auth-code-geheim&state=' + state,
      cookie: COOKIE_NAME + '=' + encodeURIComponent(cookie),
      accept: 'application/json',
    }),
    ENV,
    async (url, init) => {
      aufrufe.push({ url: String(url), init });
      if (String(url) === 'https://api.x.com/2/oauth2/token') {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            access_token: 'access-token-geheim',
            refresh_token: 'refresh-token-geheim',
            expires_in: 7200,
            token_type: 'bearer',
          }),
        };
      }
      if (String(url).startsWith('https://api.x.com/2/users/me')) {
        return { ok: true, status: 200, json: async () => ({ data: { username: 'brand-a' } }) };
      }
      throw new Error('unerwartet ' + url);
    },
    async (opts) => {
      gespeichert.push(opts);
      return { ok: true, ziel: 'blob' };
    },
  );
  assert.equal(erg.status, 200);
  assert.equal(erg.body.ok, true);
  assert.equal(erg.body.kanal, 'brand-a|x|brand-a');
  assert.equal(erg.body.username, 'brand-a');
  assert.equal(erg.body.token, 'access-token-geheim');
  assert.equal(erg.body.refresh_token, 'refresh-token-geheim');
  assert.equal(erg.body.gespeichert, true);
  assert.equal(aufrufe[0].url, 'https://api.x.com/2/oauth2/token');
  assert.equal(
    aufrufe[0].init.headers.Authorization,
    'Basic ' + Buffer.from(ENV.X_CLIENT_ID + ':' + ENV.X_CLIENT_SECRET).toString('base64'),
  );
  const form = new URLSearchParams(aufrufe[0].init.body);
  assert.equal(form.get('grant_type'), 'authorization_code');
  assert.equal(form.get('code'), 'auth-code-geheim');
  assert.equal(form.get('code_verifier'), verifier);
  assert.equal(form.get('redirect_uri'), ENV.X_REDIRECT_URI);
  assert.equal(gespeichert[0].schluessel, 'brand-a|x|brand-a');
  assert.equal(gespeichert[0].felder.refresh_token, 'refresh-token-geheim');
  assert.match(erg.headers['Set-Cookie'], /Max-Age=0/);
});

test('Callback lehnt falschen state, fehlende Sitzung und X-Fehler ab, ohne Geheimnisse zu nennen', async () => {
  const cookie = cookieSchreiben({ s: 'state-ok', v: 'verifier-ok-wert-1234567890', k: 'brand-a|x|brand-a', t: Date.now() }, ENV);
  const falsch = await callbackAntwort(
    req({
      url: '/api/auth/callback?code=auth-code-geheim&state=state-falsch',
      cookie: COOKIE_NAME + '=' + encodeURIComponent(cookie),
      accept: 'application/json',
    }),
    ENV,
    async () => { throw new Error('Tausch darf nicht kommen'); },
  );
  assert.equal(falsch.status, 400);
  assert.match(falsch.body.fehler, /state/);
  assert.equal(JSON.stringify(falsch.body).includes('auth-code-geheim'), false);

  const ohne = await callbackAntwort(
    req({ url: '/api/auth/callback?code=auth-code-geheim&state=state-ok', accept: 'application/json' }),
    ENV,
  );
  assert.equal(ohne.status, 400);
  assert.match(ohne.body.fehler, /Sitzung/);

  const abgelehnt = await callbackAntwort(
    req({ url: '/api/auth/callback?error=access_denied&state=x', accept: 'application/json' }),
    ENV,
  );
  assert.equal(abgelehnt.status, 400);

  const tauschFehler = await callbackAntwort(
    req({
      url: '/api/auth/callback?code=auth-code-geheim&state=state-ok',
      cookie: COOKIE_NAME + '=' + encodeURIComponent(cookie),
      accept: 'application/json',
    }),
    ENV,
    async () => ({
      ok: false,
      status: 400,
      json: async () => ({
        error: 'invalid_request',
        error_description: 'code auth-code-geheim secret ' + ENV.X_CLIENT_SECRET,
      }),
    }),
  );
  assert.equal(tauschFehler.status, 502);
  assert.match(tauschFehler.body.fehler, /HTTP 400/);
  assert.equal(tauschFehler.body.fehler.includes('auth-code-geheim'), false);
  assert.equal(tauschFehler.body.fehler.includes(ENV.X_CLIENT_SECRET), false);
});
