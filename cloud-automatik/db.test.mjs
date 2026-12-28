import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { erstelleDb } from './db.mjs';

const require = createRequire(import.meta.url);
const A = require('../cloud-automatik-logik.js');

test('briefAnlegen schickt den Slot-Brief und nennt die Datenbankmeldung bei 403', async () => {
  const kanal = { id: 1, handle: 'brand-a', marke: 'brand-a', plattform_code: 'instagram' };
  const zeile = A.briefZeile(kanal, '2026-12-21', true);
  assert.equal(zeile.text.startsWith('[SLOT-BRIEF Cloud-Automatik]'), true);
  assert.equal('[SLOT-BRIEF Cloud-Automatik]'.length, 28);
  assert.equal(zeile.format, 'Reel');

  const aufrufe = [];
  const db = erstelleDb({
    basis: 'https://example.test',
    token: 'user-token-test',
    anonKey: 'anon-test-key',
    fetchFn: async (url, init) => {
      aufrufe.push({ url, init });
      return {
        ok: false,
        status: 403,
        text: async () => JSON.stringify({ message: 'Das technische Konto legt nur Slot-Briefe der Cloud-Automatik an' }),
      };
    },
  });
  await assert.rejects(() => db.briefAnlegen(zeile), (err) => {
    assert.equal(err.status, 403);
    assert.match(err.message, /HTTP 403/);
    assert.match(err.message, /Slot-Briefe/);
    assert.equal(err.message.includes('user-token-test'), false);
    assert.equal(err.message.includes('anon-test-key'), false);
    return true;
  });
  assert.equal(aufrufe.length, 1);
  assert.match(aufrufe[0].url, /\/rest\/v1\/posting_beitraege$/);
  assert.equal(aufrufe[0].init.method, 'POST');
  const body = JSON.parse(aufrufe[0].init.body);
  assert.equal(body.kanal_id, 1);
  assert.equal(body.text.startsWith(A.SLOT_MARKE), true);
  assert.equal(aufrufe[0].init.headers.Authorization, 'Bearer user-token-test');
});

test('haengendeLaeufe fragt laeuft-Zeilen vor der Grenze ab', async () => {
  const aufrufe = [];
  const db = erstelleDb({
    basis: 'https://example.test',
    token: 'user-token-test',
    anonKey: 'anon-test-key',
    fetchFn: async (url, init) => {
      aufrufe.push({ url, init });
      return {
        ok: true,
        status: 200,
        text: async () => JSON.stringify([{ id: 6, status: 'laeuft', gestartet_am: '2026-12-27T05:00:00.000Z' }]),
      };
    },
  });
  const zeilen = await db.haengendeLaeufe('2026-12-27T05:05:00.000Z');
  assert.equal(zeilen.length, 1);
  assert.equal(zeilen[0].id, 6);
  assert.equal(aufrufe.length, 1);
  const url = decodeURIComponent(aufrufe[0].url);
  assert.match(url, /\/rest\/v1\/cloud_automatik_laeufe\?/);
  assert.match(url, /status=eq\.laeuft/);
  assert.match(url, /gestartet_am=lt\.2026-12-27T05:05:00\.000Z/);
  assert.equal(aufrufe[0].init.method, 'GET');
  assert.equal(aufrufe[0].init.headers.Authorization, 'Bearer user-token-test');
});

test('briefAnlegen wiederholt bei 400 ohne Pipeline-Felder', async () => {
  const zeile = A.briefZeile({ id: 2, handle: 'brand-b', marke: "brand-b", plattform_code: 'mastodon' }, '2026-12-21', true);
  assert.equal(zeile.format, '');
  let n = 0;
  const db = erstelleDb({
    basis: 'https://example.test',
    token: 'user-token-test',
    anonKey: 'anon-test-key',
    fetchFn: async (_url, init) => {
      n += 1;
      const body = JSON.parse(init.body);
      if (n === 1) {
        assert.equal(body.pipeline, 'entwurf');
        return { ok: false, status: 400, text: async () => JSON.stringify({ message: 'pipeline unbekannt' }) };
      }
      assert.equal(body.pipeline, undefined);
      assert.equal(body.text.startsWith(A.SLOT_MARKE), true);
      return { ok: true, status: 201, text: async () => JSON.stringify([{ id: 77, ...body }]) };
    },
  });
  const neu = await db.briefAnlegen(zeile);
  assert.equal(neu.id, 77);
  assert.equal(n, 2);
});
