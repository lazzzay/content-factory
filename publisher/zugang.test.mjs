import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parseZugangJson, persistiereKanalZugang, ladeZugangMitOverlay, mischeOverlay,
} from './zugang.mjs';

const SCHLUESSEL = 'brand-a|x|brand-a';
const REFRESH_ALT = 'x-refresh-alt-aaaa';
const REFRESH_NEU = 'x-refresh-neu-bbbb';
const ACCESS = 'x-access-token-cccc';

test('parseZugangJson nimmt expires_at und die X-OAuth-Felder', () => {
  const gelesen = parseZugangJson(JSON.stringify({
    kanaele: {
      [SCHLUESSEL]: {
        token: ACCESS,
        refresh_token: REFRESH_ALT,
        client_id: 'x-client-id',
        client_secret: 'x-client-secret-wert',
        expires_at: '2026-12-22T12:00:00.000Z',
        unbekannt: 'weg',
      },
    },
  }));
  const kanal = gelesen.kanaele[SCHLUESSEL];
  assert.equal(kanal.refresh_token, REFRESH_ALT);
  assert.equal(kanal.client_id, 'x-client-id');
  assert.equal(kanal.expires_at, '2026-12-22T12:00:00.000Z');
  assert.equal(kanal.unbekannt, undefined);
  assert.equal(gelesen.geheimnisse.includes(REFRESH_ALT), true);
});

test('persistiereKanalZugang schreibt rotierende Tokens in die private Datei', async () => {
  const dateien = {
    '/tmp/posting.json': {
      mode: 0o100600,
      inhalt: JSON.stringify({
        kanaele: {
          [SCHLUESSEL]: {
            token: 'alt-token',
            refresh_token: REFRESH_ALT,
            client_id: 'x-client-id',
            client_secret: 'x-client-secret-wert',
          },
        },
      }),
    },
  };
  const io = {
    statSync: (p) => {
      if (!dateien[p]) throw new Error('fehlt');
      return { mode: dateien[p].mode };
    },
    readFileSync: (p) => dateien[p].inhalt,
    writeFileSync: (p, inhalt) => {
      dateien[p] = { mode: 0o100600, inhalt: String(inhalt) };
    },
    renameSync: (von, nach) => {
      dateien[nach] = dateien[von];
      delete dateien[von];
    },
    chmodSync: () => {},
    mkdirSync: () => {},
  };
  const erg = await persistiereKanalZugang({
    env: { POSTING_ZUGANG_DATEI: '/tmp/posting.json' },
    schluessel: SCHLUESSEL,
    felder: { token: ACCESS, refresh_token: REFRESH_NEU, expires_at: '2026-12-22T14:00:00.000Z' },
    dateiIo: io,
  });
  assert.equal(erg.ok, true);
  assert.equal(erg.ziel, 'datei');
  const json = JSON.parse(dateien['/tmp/posting.json'].inhalt);
  assert.equal(json.kanaele[SCHLUESSEL].refresh_token, REFRESH_NEU);
  assert.equal(json.kanaele[SCHLUESSEL].token, ACCESS);
  assert.equal(json.kanaele[SCHLUESSEL].client_secret, 'x-client-secret-wert');
});

test('Cloud-JSON ohne Datei speichert rotierende Tokens im Overlay und lädt sie wieder', async () => {
  const blobs = {};
  const env = {
    POSTING_ZUGANG_JSON: JSON.stringify({
      kanaele: {
        [SCHLUESSEL]: {
          refresh_token: REFRESH_ALT,
          client_id: 'x-client-id',
          client_secret: 'x-client-secret-wert',
        },
      },
    }),
  };
  const blobPut = async (pfad, inhalt) => { blobs[pfad] = String(inhalt); };
  const blobGet = async (pfad) => (blobs[pfad] ? { text: async () => blobs[pfad] } : null);
  const geschrieben = await persistiereKanalZugang({
    env,
    schluessel: SCHLUESSEL,
    felder: { token: ACCESS, refresh_token: REFRESH_NEU, expires_at: '2026-12-22T14:00:00.000Z' },
    blobPut,
    blobGet,
    dateiIo: {
      statSync: () => { throw new Error('keine Datei'); },
      readFileSync: () => { throw new Error('keine Datei'); },
    },
  });
  assert.equal(geschrieben.ok, true);
  assert.equal(geschrieben.ziel, 'blob');
  const geladen = await ladeZugangMitOverlay(env, {
    statSync: () => { throw new Error('keine Datei'); },
    readFileSync: () => { throw new Error('keine Datei'); },
  }, blobGet);
  assert.equal(geladen.kanaele[SCHLUESSEL].refresh_token, REFRESH_NEU);
  assert.equal(geladen.kanaele[SCHLUESSEL].token, ACCESS);
  assert.equal(geladen.geheimnisse.includes(REFRESH_NEU), true);
});

test('mischeOverlay überschreibt nur Token-Felder', () => {
  const gemischt = mischeOverlay({
    kanaele: { [SCHLUESSEL]: { client_id: 'id', refresh_token: REFRESH_ALT, token: 'alt' } },
    geheimnisse: [REFRESH_ALT],
    fehler: '',
  }, {
    [SCHLUESSEL]: { refresh_token: REFRESH_NEU, token: ACCESS },
  });
  assert.equal(gemischt.kanaele[SCHLUESSEL].client_id, 'id');
  assert.equal(gemischt.kanaele[SCHLUESSEL].refresh_token, REFRESH_NEU);
});
