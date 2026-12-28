import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { waehle, lauf, HAENGT_TEXT, SCHON_DRAUSSEN, SICHERHEIT_MS } from './logik.mjs';
import { adapterFuer, oauthSignatur } from './adapter.mjs';
import { leseZugang, dateiIstPrivat } from './zugang.mjs';
import { anmelden, erstelleDb } from './db.mjs';
import { haupt } from './lauf.mjs';

const require = createRequire(import.meta.url);
const logik = require('../posting-logik.js');
const hier = path.dirname(fileURLToPath(import.meta.url));
const wurzel = path.resolve(hier, '..');

function lesen(rel) {
  return fs.readFileSync(path.join(wurzel, rel), 'utf8');
}

function antwort(status, json, headers = {}) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: (name) => headers[name.toLowerCase()] || null },
    json: async () => json,
    text: async () => JSON.stringify(json),
    arrayBuffer: async () => new ArrayBuffer(0),
  };
}

function zeile(extra) {
  return {
    id: 7,
    status: 'freigegeben',
    freigabe: 'freigegeben',
    geplant_fuer: '2026-12-14T11:00:00.000Z',
    plattform_code: 'mastodon',
    titel: '',
    text: 'Ein Satz.',
    medien: [],
    zusatz: {},
    ergebnis: '',
    posting_kanaele: {
      schluessel: 'brand-b|mastodon|brand-b',
      anschluss: 'bereit',
      automatisch: true,
      bestaetigt: true,
      veroeffentlichung: 'official_api',
      handle: 'brand-b',
      aktiv: true,
    },
    ...extra,
  };
}

test('Beispiel-Kanäle sind eindeutig und ohne automatische Handarbeit', () => {
  const kanaele = JSON.parse(lesen('publisher/kanaele.json'));
  assert.equal(kanaele.length, 7);
  const keys = new Set(kanaele.map((k) => k.schluessel));
  assert.equal(keys.size, 7);
  for (const k of kanaele) {
    if (k.veroeffentlichung !== 'official_api') assert.equal(k.automatisch, false);
    if (!k.bestaetigt) assert.equal(k.automatisch, false);
    assert.match(k.marke, /^brand-[abc]$/);
  }
  assert.equal(kanaele.find((k) => k.schluessel === 'brand-a|instagram|brand-a').konto_art, 'main');
  assert.equal(kanaele.find((k) => k.schluessel === 'brand-a|tiktok|brand-a-clips').konto_art, 'masse');
  assert.equal(kanaele.find((k) => k.schluessel === 'brand-c|resend|brand-c-newsletter').plattform_code, 'resend');
});

test('Schema legt Posting-Tabellen an und lässt die Content-Kopie in Ruhe', () => {
  const sql = lesen('supabase/migrations/0023_posting.sql') + lesen('supabase/migrations/0028_cloud_automatik.sql') + lesen('supabase/migrations/0030_cms_masse_snapchat.sql');
  assert.match(lesen('supabase/schema.sql'), /create table if not exists public\.posting_kanaele/);
  assert.equal(sql.includes('alter table public.content_posts'), false);
  assert.equal(sql.includes('alter table public.content_wuensche'), false);
  assert.match(sql, /official_api' and k\.automatisch and k\.bestaetigt and k\.aktiv/);
  assert.match(sql, /Ohne Freigabe veröffentlicht der Publisher nichts/);
  assert.equal((sql.match(/posting-medien/g) || []).length > 0, true);
});

test('Berliner Zeit, Winter und Sommer', () => {
  assert.equal(logik.berlinIso('2026-01-15T18:00'), '2026-01-15T17:00:00.000Z');
  assert.equal(logik.berlinIso('2026-07-15T18:00'), '2026-07-15T16:00:00.000Z');
  assert.equal(logik.feldBerlin('2026-01-15T17:00:00.000Z'), '2026-01-15T18:00');
  assert.equal(logik.berlinIso('kein-datum'), '');
  assert.match(logik.escapeHtml('<b>&"\''), /&lt;b&gt;&amp;/);
});

test('nur bestätigte Schnittstellen gehen an den Publisher', () => {
  assert.equal(logik.gehtAnPublisher({ aktiv: true, veroeffentlichung: 'official_api', automatisch: true, bestaetigt: true, anschluss: 'aus' }), true);
  assert.equal(logik.gehtAnPublisher({ aktiv: true, veroeffentlichung: 'manual', automatisch: false, bestaetigt: true }), false);
  assert.equal(logik.gehtAnPublisher({ aktiv: true, veroeffentlichung: 'official_api_limited', automatisch: false, bestaetigt: true }), false);
  assert.equal(logik.gehtAnPublisher({ aktiv: true, veroeffentlichung: 'official_api', automatisch: false, bestaetigt: false }), false);
  assert.deepEqual(logik.freigabePatch(), { freigabe: 'freigegeben', pipeline: 'freigabe' });
});

test('Auswahl lässt Unfreigegebenes, Zukünftiges und Kanäle ohne Anschluss liegen', () => {
  const jetzt = new Date('2026-12-14T12:00:00.000Z');
  const zugang = { kanaele: { 'brand-b|mastodon|brand-b': { token: 'mastodon-token-test', server: 'https://mastodon.social' } } };
  const plan = waehle([
    zeile(),
    zeile({ id: 1, freigabe: 'offen', status: 'entwurf' }),
    zeile({ id: 2, status: 'freigegeben', freigabe: 'offen' }),
    zeile({ id: 3, geplant_fuer: '2026-12-15T12:00:00.000Z' }),
    zeile({ id: 4, posting_kanaele: { ...zeile().posting_kanaele, anschluss: 'aus' } }),
    zeile({ id: 5, plattform_code: 'xing', posting_kanaele: { ...zeile().posting_kanaele, schluessel: 'brand-a|xing|probe', veroeffentlichung: 'manual', automatisch: false } }),
    zeile({ id: 6, plattform_code: 'kick', posting_kanaele: { ...zeile().posting_kanaele, schluessel: 'brand-b|kick|brand-b' } }),
  ], { zugang, jetzt });
  assert.deepEqual(plan.senden.map((p) => p.id), [7]);
  assert.deepEqual(plan.ueberspringen.map((p) => p.id).sort(), [4, 5, 6]);
});

test('fehlende Zugangsdaten eines Kanals halten den anderen nicht auf', async () => {
  const abgeschlossen = [];
  const bericht = await lauf({
    db: {
      async faellige() {
        return [
          zeile({ id: 21 }),
          zeile({
            id: 22,
            plattform_code: 'instagram',
            text: 'Bild',
            medien: [{ art: 'bild', url: 'https://cdn.example.test/a.jpg' }],
            posting_kanaele: {
              schluessel: 'brand-a|instagram|brand-a',
              anschluss: 'bereit',
              automatisch: true,
              bestaetigt: true,
              veroeffentlichung: 'official_api',
              aktiv: true,
            },
          }),
        ];
      },
      async haengende() { return []; },
      async belegen() { return true; },
      async abschliessen(id, felder) { abgeschlossen.push({ id, ...felder }); return true; },
      async merken() {},
    },
    zugang: { kanaele: { 'brand-b|mastodon|brand-b': { token: 'mastodon-token-test', server: 'https://mastodon.social' } }, geheimnisse: [] },
    jetzt: new Date('2026-12-14T12:00:00.000Z'),
    io: {
      sende: async (url) => {
        if (String(url).endsWith('/api/v1/statuses')) return antwort(200, { id: 'm-21' });
        throw new Error('Instagram ohne Zugang darf nicht senden');
      },
    },
  });
  assert.equal(bericht.gesendet, 1);
  assert.equal(bericht.uebersprungen, 1);
  assert.equal(abgeschlossen[0].extern_id, 'm-21');
});

test('ohne Zugangsdaten wird nichts gesendet', async () => {
  const gesendet = [];
  const gemerkt = [];
  const bericht = await lauf({
    db: {
      async faellige() { return [zeile()]; },
      async haengende() { return []; },
      async belegen() { throw new Error('belegen ohne Zugangsdaten'); },
      async abschliessen() { throw new Error('abschluss ohne Zugangsdaten'); },
      async merken(_id, text) { gemerkt.push(text); },
    },
    zugang: { kanaele: {}, geheimnisse: [] },
    jetzt: new Date('2026-12-14T12:00:00.000Z'),
    io: { sende: async () => { gesendet.push(1); } },
  });
  assert.equal(gesendet.length, 0);
  assert.equal(bericht.gesendet, 0);
  assert.equal(bericht.uebersprungen, 1);
  assert.match(gemerkt[0], /Nichts gesendet/);
});

test('Trockenlauf sendet nicht, auch mit Zugangsdaten', async () => {
  const gesendet = [];
  const bericht = await lauf({
    trocken: true,
    db: {
      async faellige() { return [zeile()]; },
      async haengende() { return [{ id: 9 }]; },
      async belegen() { throw new Error('belegen im Trockenlauf'); },
      async abschliessen() { throw new Error('abschluss im Trockenlauf'); },
      async merken() { throw new Error('merken im Trockenlauf'); },
    },
    zugang: { kanaele: { 'brand-b|mastodon|brand-b': { token: 'mastodon-token-test', server: 'https://mastodon.social' } }, geheimnisse: [] },
    jetzt: new Date('2026-12-14T12:00:00.000Z'),
    io: { sende: async () => { gesendet.push(1); } },
  });
  assert.equal(gesendet.length, 0);
  assert.equal(bericht.trocken, 1);
  assert.equal(bericht.gesendet, 0);
});

test('Mastodon-Adapter sendet einen Status und keine Geheimnisse ins Ergebnis', async () => {
  const zugang = {
    kanaele: { 'brand-b|mastodon|brand-b': { token: 'mastodon-token-test', server: 'https://mastodon.social' } },
    geheimnisse: ['mastodon-token-test'],
  };
  const gesendet = [];
  const abgeschlossen = [];
  const bericht = await lauf({
    db: {
      async faellige() { return [zeile()]; },
      async haengende() { return []; },
      async belegen(id) { assert.equal(id, 7); return true; },
      async abschliessen(_id, felder) { abgeschlossen.push(felder); return true; },
      async merken() {},
    },
    zugang,
    jetzt: new Date('2026-12-14T12:00:00.000Z'),
    io: {
      sende: async (url, init) => {
        gesendet.push({ url, init });
        if (url.endsWith('/api/v1/statuses')) return antwort(200, { id: '99' });
        throw new Error('unerwartet ' + url);
      },
    },
  });
  assert.equal(bericht.gesendet, 1);
  assert.equal(gesendet.length, 1);
  assert.equal(gesendet[0].url, 'https://mastodon.social/api/v1/statuses');
  assert.equal(gesendet[0].init.headers.Authorization, 'Bearer mastodon-token-test');
  assert.equal(JSON.parse(gesendet[0].init.body).status, 'Ein Satz.');
  assert.equal(abgeschlossen[0].status, 'veroeffentlicht');
  assert.equal(abgeschlossen[0].extern_id, '99');
  assert.equal(JSON.stringify(bericht).includes('mastodon-token-test'), false);

  const fehler = [];
  await lauf({
    db: {
      async faellige() { return [zeile({ id: 8 })]; },
      async haengende() { return []; },
      async belegen() { return true; },
      async abschliessen(_id, felder) { fehler.push(felder); return true; },
      async merken() {},
    },
    zugang,
    jetzt: new Date('2026-12-14T12:00:00.000Z'),
    io: { sende: async () => { throw new Error('netz mastodon-token-test'); } },
  });
  assert.equal(fehler[0].status, 'fehlgeschlagen');
  assert.equal(fehler[0].ergebnis.includes('mastodon-token-test'), false);
  assert.match(fehler[0].ergebnis, /\[entfernt\]/);
});

test('Instagram ohne öffentliche Adresse geht nicht raus, X mit Bild darf in die Auswahl', () => {
  const jetzt = new Date('2026-12-14T12:00:00.000Z');
  const zugang = { kanaele: {
    'brand-a|instagram|brand-a-clips': { token: 'ig-token-test', ig_user_id: '17841400000000000' },
    'brand-a|x|brand-a': { token: 'x-token-test' },
  } };
  const plan = waehle([
    zeile({
      id: 11,
      plattform_code: 'instagram',
      medien: [{ art: 'bild', pfad: 'brand-a/bild.jpg', name: 'bild.jpg' }],
      posting_kanaele: { schluessel: 'brand-a|instagram|brand-a-clips', anschluss: 'bereit', automatisch: true, bestaetigt: true, veroeffentlichung: 'official_api', aktiv: true },
    }),
    zeile({
      id: 12,
      plattform_code: 'x',
      medien: [{ art: 'bild', pfad: 'brand-a/bild.jpg' }],
      posting_kanaele: { schluessel: 'brand-a|x|brand-a', anschluss: 'bereit', automatisch: true, bestaetigt: true, veroeffentlichung: 'official_api', aktiv: true },
    }),
  ], { zugang, jetzt });
  assert.equal(plan.senden.length, 1);
  assert.equal(plan.senden[0].id, 12);
  assert.equal(plan.ueberspringen.length, 1);

  const karussell = waehle([
    zeile({
      id: 13,
      plattform_code: 'instagram',
      text: 'Karussell',
      medien: [
        { art: 'link', url: 'https://cdn.example.test/1.jpg' },
        { art: 'link', url: 'https://cdn.example.test/2.jpg' },
        { art: 'link', url: 'https://cdn.example.test/3.jpg' },
      ],
      posting_kanaele: { schluessel: 'brand-a|instagram|brand-a-clips', anschluss: 'bereit', automatisch: true, bestaetigt: true, veroeffentlichung: 'official_api', aktiv: true },
    }),
  ], { zugang, jetzt });
  assert.equal(karussell.senden.length, 1);
  assert.equal(karussell.senden[0].medien.length, 3);
  assert.deepEqual(karussell.senden[0].medien.map((m) => m.url), [
    'https://cdn.example.test/1.jpg',
    'https://cdn.example.test/2.jpg',
    'https://cdn.example.test/3.jpg',
  ]);
});

test('YouTube baut den Upload, Kick sendet nie', async () => {
  const yt = adapterFuer('youtube');
  const aufrufe = [];
  const ergebnis = await yt.veroeffentlichen(
    { titel: 'Kurz', text: 'Beschreibung', medien: [{ art: 'video', pfad: 'brand-a/clip.mp4', name: 'clip.mp4' }] },
    { token: 'yt-token-test' },
    {
      ladeMedium: async () => ({ bytes: new Uint8Array([1, 2, 3]), typ: 'video/mp4', name: 'clip.mp4' }),
      sende: async (url, init) => {
        aufrufe.push({ url, init });
        if (aufrufe.length === 1) return antwort(200, {}, { location: 'https://upload.example.test/resume' });
        return antwort(200, { id: 'video123' });
      },
    },
  );
  assert.equal(ergebnis.extern_id, 'video123');
  assert.match(aufrufe[0].url, /youtube\/v3\/videos/);
  assert.equal(aufrufe[1].url, 'https://upload.example.test/resume');
  assert.equal(adapterFuer('kick').kannSenden, false);
  assert.equal(adapterFuer('kick').bereit({ token: 'egal' }), false);
  assert.equal(adapterFuer('medium').kannSenden, false);
  assert.equal(adapterFuer('twitch').kannSenden, false);
  await assert.rejects(() => adapterFuer('kick').veroeffentlichen({}, {}, {}), /Kick/);
});

test('Tumblr signiert, legt den Schlüssel nicht in den Body', () => {
  const sig = oauthSignatur({
    method: 'POST',
    url: 'https://api.tumblr.com/v2/blog/brand-b/posts',
    params: { oauth_consumer_key: 'ck', oauth_nonce: 'n', oauth_timestamp: '1', oauth_token: 'tk' },
    consumerSecret: 'cs',
    tokenSecret: 'ts',
  });
  assert.equal(sig, oauthSignatur({
    method: 'POST',
    url: 'https://api.tumblr.com/v2/blog/brand-b/posts',
    params: { oauth_token: 'tk', oauth_timestamp: '1', oauth_nonce: 'n', oauth_consumer_key: 'ck' },
    consumerSecret: 'cs',
    tokenSecret: 'ts',
  }));
  assert.equal(adapterFuer('tumblr').bereit({ api_key: 'a', api_secret: 'b', token: 'c', token_secret: 'd', blog: 'brand-b' }), true);
  assert.equal(adapterFuer('tumblr').bereit({ api_key: 'a' }), false);
});

test('Zugangsdatei: privat, kein service_role, fehlende Datei sendet nicht', () => {
  assert.equal(dateiIstPrivat(0o100600), true);
  assert.equal(dateiIstPrivat(0o100644), false);
  const leer = leseZugang({ POSTING_ZUGANG_DATEI: '' });
  assert.deepEqual(leer.kanaele, {});
  const jwt = ['e30', Buffer.from(JSON.stringify({ role: 'service_role' })).toString('base64url'), 'x'].join('.');
  const io = {
    statSync: () => ({ mode: 0o100600 }),
    readFileSync: () => JSON.stringify({ kanaele: { 'brand-b|mastodon|brand-b': { token: jwt, server: 'https://mastodon.social' } } }),
  };
  const abgelehnt = leseZugang({ POSTING_ZUGANG_DATEI: '/tmp/posting.json' }, io);
  assert.deepEqual(abgelehnt.kanaele, {});
  assert.match(abgelehnt.fehler, /service_role/);
  const offen = leseZugang({ POSTING_ZUGANG_DATEI: '/tmp/posting.json' }, { statSync: () => ({ mode: 0o100644 }), readFileSync: () => '{}' });
  assert.match(offen.fehler, /lesbar/);
  assert.equal(offen.fehler.includes('token'), false);
});

test('Anmeldung und REST nennen keine Schlüssel in Fehlern', async () => {
  const passwort = 'geheim-passwort-123';
  await assert.rejects(() => anmelden({
    basis: 'https://example.test',
    anonKey: 'anon-test-key',
    email: 'technik@example.test',
    passwort,
    fetchFn: async (_url, init) => {
      assert.equal(JSON.parse(init.body).password, passwort);
      return { ok: false, status: 401, text: async () => passwort };
    },
  }), (err) => {
    assert.match(err.message, /HTTP 401/);
    assert.equal(err.message.includes(passwort), false);
    assert.equal(err.message.includes('anon-test-key'), false);
    return true;
  });

  const aufrufe = [];
  const db = erstelleDb({
    basis: 'https://example.test',
    token: 'user-token-test',
    anonKey: 'anon-test-key',
    fetchFn: async (url, init) => {
      aufrufe.push({ url, init });
      return { ok: true, status: 200, text: async () => '[]' };
    },
  });
  await db.faellige('2026-12-14T12:00:00.000Z');
  const faelligUrl = decodeURIComponent(aufrufe[0].url);
  assert.match(faelligUrl, /status=eq\.freigegeben/);
  assert.match(faelligUrl, /freigabe=eq\.freigegeben/);
  assert.match(faelligUrl, /posting_kanaele!inner/);
  assert.match(faelligUrl, /posting_kanaele\.anschluss=eq\.bereit/);
  assert.match(faelligUrl, /order=geplant_fuer\.asc,id\.asc/);
  assert.equal(aufrufe[0].init.headers.apikey, 'anon-test-key');
  assert.equal(aufrufe[0].init.headers.Authorization, 'Bearer user-token-test');
});

test('Start ohne Umgebung ruft das Netz nicht auf', async () => {
  const alt = process.exitCode;
  const aufrufe = [];
  await haupt({ env: {}, argv: ['node', 'lauf.mjs'], fetchFn: async () => { aufrufe.push(1); } });
  assert.equal(aufrufe.length, 0);
  process.exitCode = alt;
});

test('Content-Seite bleibt die bisherige Ansicht', () => {
  const html = lesen('content.html');
  assert.match(html, /content\.js/);
  assert.match(html, /id="main"/);
  assert.match(html, /cms\.js/);
  assert.match(html, /id="planer"/);
  assert.match(lesen('content.js'), /content_posts/);
  assert.match(lesen('cms.js'), /posting_beitraege/);
  assert.match(lesen('cms.js'), /Freigeben/);
  assert.match(lesen('posting.js'), /Freigeben/);
  assert.match(lesen('posting.js'), /data-kopieren/);
  assert.equal(lesen('posting.js').includes('api.x.com'), false);
  assert.equal(lesen('cms.js').includes('api.x.com'), false);
});

test('Medien, Resend und Buffer bleiben im Adapter und senden im Test nichts Echtes', async () => {
  const bild = { bytes: new Uint8Array([1, 2, 3]), typ: 'image/jpeg', name: 'bild.jpg' };
  const bluesky = adapterFuer('bluesky');
  assert.equal(bluesky.pruefe({ text: 'Hallo', medien: [{ art: 'bild', pfad: 'a.jpg' }] }).ok, true);
  const bAufrufe = [];
  const bErg = await bluesky.veroeffentlichen(
    { text: 'Hallo', medien: [{ art: 'bild', pfad: 'a.jpg', name: 'a.jpg' }] },
    { identifier: 'brand-b.bsky.social', passwort: 'app-pass', server: 'https://bsky.social' },
    {
      ladeMedium: async () => bild,
      sende: async (url, init) => {
        bAufrufe.push(url);
        if (String(url).includes('createSession')) return antwort(200, { accessJwt: 'jwt', did: 'did:plc:x' });
        if (String(url).includes('uploadBlob')) return antwort(200, { blob: { ref: 'blob' } });
        return antwort(200, { uri: 'at://did:plc:x/app.bsky.feed.post/1' });
      },
    },
  );
  assert.equal(bErg.extern_id, 'at://did:plc:x/app.bsky.feed.post/1');
  assert.equal(bAufrufe.some((u) => String(u).includes('uploadBlob')), true);

  const x = adapterFuer('x');
  const xErg = await x.veroeffentlichen(
    { text: 'Hallo', medien: [{ art: 'bild', pfad: 'a.jpg' }] },
    { token: 'x-token-test' },
    {
      ladeMedium: async () => bild,
      sende: async (url) => {
        if (String(url).includes('/media/upload')) return antwort(200, { data: { id: 'm1' } });
        return antwort(200, { data: { id: 't1' } });
      },
    },
  );
  assert.equal(xErg.extern_id, 't1');
  const xText = await x.veroeffentlichen(
    { text: 'Nur Text', medien: [] },
    { token: 'x-token-test' },
    { sende: async () => antwort(200, { data: { id: 't2' } }) },
  );
  assert.equal(xText.extern_id, 't2');

  const li = adapterFuer('linkedin');
  const liErg = await li.veroeffentlichen(
    { text: 'Hallo LinkedIn', medien: [{ art: 'bild', pfad: 'a.jpg' }] },
    { token: 'li-token', autor: 'urn:li:person:abc' },
    {
      ladeMedium: async () => bild,
      sende: async (url) => {
        if (String(url).includes('initializeUpload')) {
          return antwort(200, { value: { uploadUrl: 'https://upload.example.test/li', image: 'urn:li:image:1' } });
        }
        if (String(url).includes('upload.example.test')) return antwort(200, {});
        return antwort(201, {}, { 'x-restli-id': 'urn:li:share:1' });
      },
    },
  );
  assert.equal(liErg.extern_id, 'urn:li:share:1');

  const tb = adapterFuer('tumblr');
  assert.equal(tb.pruefe({ text: 'Hallo', medien: [] }).ok, true);
  const tbErg = await tb.veroeffentlichen(
    { text: 'Hallo', medien: [{ art: 'bild', url: 'https://cdn.example.test/a.jpg' }] },
    { api_key: 'a', api_secret: 'b', token: 'c', token_secret: 'd', blog: 'brand-b' },
    { sende: async () => antwort(200, { response: { id: '99' } }) },
  );
  assert.equal(tbErg.extern_id, '99');

  const rs = adapterFuer('resend');
  assert.equal(rs.bereit({ api_key: 're_test_xxx', audience_id: 'aud_1', from: 'brand-c <news@brand-c.example>' }), true);
  assert.equal(rs.bereit({ api_key: 're_test_xxx' }), false);
  const rAufrufe = [];
  const rErg = await rs.veroeffentlichen(
    { titel: 'Gift notes', text: 'A short note.' },
    { api_key: 're_test_xxx', audience_id: 'aud_1', from: 'brand-c <news@brand-c.example>' },
    {
      sende: async (url) => {
        rAufrufe.push(String(url));
        if (String(url).endsWith('/broadcasts')) return antwort(200, { id: 'bc_1' });
        return antwort(200, { id: 'bc_1' });
      },
    },
  );
  assert.equal(rErg.extern_id, 'bc_1');
  assert.equal(rAufrufe.some((u) => u.includes('api.resend.com/broadcasts')), true);

  const tt = adapterFuer('tiktok');
  assert.equal(tt.bereit({ buffer_profile_id: 'p1', buffer_token: 'buf-token' }), true);
  assert.equal(tt.bereit({ token: 'tt', oeffentlich: true }), true);
  const buf = await tt.veroeffentlichen(
    { text: 'Clip', medien: [{ art: 'video', url: 'https://cdn.example.test/v.mp4' }] },
    { buffer_profile_id: 'p1', buffer_token: 'buf-token' },
    { sende: async (url, init) => {
      assert.equal(String(url).includes('bufferapp.com'), false);
      if (String(url) === 'https://api.buffer.com') {
        const body = JSON.parse(init.body);
        if (String(body.query).includes('BufferKanal')) {
          return antwort(200, { data: { channel: { id: 'p1', organizationId: 'org1' } } });
        }
        return antwort(200, { data: { createPost: { __typename: 'PostActionSuccess', post: { id: 'buf1' } } } });
      }
      assert.equal(String(url), 'https://uploads.buffer.com/uploads/url');
      return antwort(200, { id: 'asset1', status: 'ready' });
    } },
  );
  assert.equal(buf.extern_id, 'buf1');
});

test('fällige Abfrage nimmt nur bereite Kanäle und zählt wartende Aus-Kanäle getrennt', async () => {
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
        headers: { get: (name) => (String(name).toLowerCase() === 'content-range' ? '0-0/4' : null) },
        text: async () => '[]',
      };
    },
  });
  await db.faellige('2026-12-14T12:00:00.000Z');
  const url = decodeURIComponent(aufrufe[0].url);
  assert.match(url, /posting_kanaele!inner/);
  assert.match(url, /posting_kanaele\.anschluss=eq\.bereit/);
  assert.match(url, /order=geplant_fuer\.asc,id\.asc/);
  assert.match(url, /limit=10/);
  const wartend = await db.wartendAus('2026-12-14T12:00:00.000Z');
  assert.equal(wartend, 4);
  const wartendUrl = decodeURIComponent(aufrufe[1].url);
  assert.match(wartendUrl, /posting_kanaele!inner/);
  assert.match(wartendUrl, /posting_kanaele\.anschluss=neq\.bereit/);
  assert.equal(aufrufe[1].init.headers.Prefer, 'count=exact');
});

test('Standardmarge ist 110 Sekunden, damit ein Karussell vor dem Vercel-Limit nicht mehr belegt wird', () => {
  assert.equal(SICHERHEIT_MS, 110_000);
});

test('Standardmarge belegt keinen Beitrag, wenn weniger als 110 Sekunden Restzeit bleiben', async () => {
  const belegt = [];
  const bericht = await lauf({
    db: {
      async faellige() { return [zeile({ id: 301 })]; },
      async haengende() { return []; },
      async belegen(id) { belegt.push(id); return true; },
      async abschliessen() { return true; },
      async merken() {},
    },
    zugang: { kanaele: { 'brand-b|mastodon|brand-b': { token: 'mastodon-token-test', server: 'https://mastodon.social' } }, geheimnisse: [] },
    jetzt: new Date('2026-12-14T12:00:00.000Z'),
    deadlineMs: 1_000_000 + 109_000,
    jetztMs: () => 1_000_000,
    io: { sende: async () => { throw new Error('Zeitlimit darf nicht senden'); } },
  });
  assert.equal(belegt.length, 0);
  assert.equal(bericht.gesendet, 0);
  assert.equal(bericht.zeitlimit_erreicht, true);
});

test('Zeitbudget belegt keinen weiteren Beitrag, wenn die Restzeit unter der Marge liegt', async () => {
  const belegt = [];
  let uhr = 1_000_000;
  const bericht = await lauf({
    db: {
      async faellige() { return [zeile({ id: 31 }), zeile({ id: 32 })]; },
      async haengende() { return []; },
      async belegen(id) { belegt.push(id); return true; },
      async abschliessen() { return true; },
      async merken() {},
    },
    zugang: { kanaele: { 'brand-b|mastodon|brand-b': { token: 'mastodon-token-test', server: 'https://mastodon.social' } }, geheimnisse: [] },
    jetzt: new Date('2026-12-14T12:00:00.000Z'),
    deadlineMs: 1_000_000 + 50_000,
    jetztMs: () => uhr,
    sicherheitMs: 60_000,
    io: { sende: async () => { throw new Error('Zeitlimit darf nicht senden'); } },
  });
  assert.equal(belegt.length, 0);
  assert.equal(bericht.gesendet, 0);
  assert.equal(bericht.zeitlimit_erreicht, true);

  const belegt2 = [];
  uhr = 0;
  const zweiter = await lauf({
    db: {
      async faellige() { return [zeile({ id: 41 }), zeile({ id: 42 })]; },
      async haengende() { return []; },
      async belegen(id) { belegt2.push(id); return true; },
      async abschliessen() { return true; },
      async merken() {},
    },
    zugang: { kanaele: { 'brand-b|mastodon|brand-b': { token: 'mastodon-token-test', server: 'https://mastodon.social' } }, geheimnisse: [] },
    jetzt: new Date('2026-12-14T12:00:00.000Z'),
    deadlineMs: 120_000,
    jetztMs: () => uhr,
    sicherheitMs: 60_000,
    io: {
      sende: async (url) => {
        uhr = 70_000;
        if (String(url).endsWith('/api/v1/statuses')) return antwort(200, { id: 'm-41' });
        throw new Error('unerwartet ' + url);
      },
    },
  });
  assert.deepEqual(belegt2, [41]);
  assert.equal(zweiter.gesendet, 1);
  assert.equal(zweiter.zeitlimit_erreicht, true);
});

test('Dispatch sendet nicht erneut, wenn extern_id schon gesetzt ist', async () => {
  const gesendet = [];
  const gemerkt = [];
  const belegt = [];
  const plan = waehle([zeile({ extern_id: 'schon-da' })], {
    zugang: { kanaele: { 'brand-b|mastodon|brand-b': { token: 'mastodon-token-test', server: 'https://mastodon.social' } } },
    jetzt: new Date('2026-12-14T12:00:00.000Z'),
  });
  assert.equal(plan.senden.length, 0);
  assert.equal(plan.ueberspringen[0].grund, SCHON_DRAUSSEN);
  const bericht = await lauf({
    db: {
      async faellige() { return [zeile({ extern_id: 'schon-da' })]; },
      async haengende() { return []; },
      async belegen(id) { belegt.push(id); return true; },
      async abschliessen() { throw new Error('kein Abschluss bei vorhandener extern_id'); },
      async merken(_id, text) { gemerkt.push(text); },
    },
    zugang: { kanaele: { 'brand-b|mastodon|brand-b': { token: 'mastodon-token-test', server: 'https://mastodon.social' } }, geheimnisse: [] },
    jetzt: new Date('2026-12-14T12:00:00.000Z'),
    io: { sende: async () => { gesendet.push(1); } },
  });
  assert.equal(gesendet.length, 0);
  assert.equal(belegt.length, 0);
  assert.equal(bericht.gesendet, 0);
  assert.equal(bericht.uebersprungen, 1);
  assert.equal(gemerkt[0], SCHON_DRAUSSEN);
});

test('hängende Sperre warnt vor dem nächsten Versuch den Live-Status zu prüfen', async () => {
  const abgeschlossen = [];
  const bericht = await lauf({
    db: {
      async faellige() { return []; },
      async haengende() { return [{ id: 9, status: 'in_arbeit' }]; },
      async belegen() { return false; },
      async abschliessen(id, felder) { abgeschlossen.push({ id, ...felder }); return true; },
      async merken() {},
    },
    zugang: { kanaele: {}, geheimnisse: [] },
    jetzt: new Date('2026-12-14T12:00:00.000Z'),
    io: { sende: async () => { throw new Error('kein Versand'); } },
  });
  assert.equal(bericht.fehler, 1);
  assert.equal(abgeschlossen[0].status, 'fehlgeschlagen');
  assert.equal(abgeschlossen[0].ergebnis, HAENGT_TEXT);
  assert.match(abgeschlossen[0].ergebnis, /Zeitüberschreitung/);
  assert.match(abgeschlossen[0].ergebnis, /Live-Status auf der Plattform prüfen/);
  assert.match(abgeschlossen[0].ergebnis, /Doppel-Post/);
});

test('neue Dateien enthalten keinen anon-Schlüssel', () => {
  const dateien = [
    'posting.js', 'posting-logik.js', 'posting.css', 'publisher/adapter.mjs', 'publisher/logik.mjs',
    'publisher/db.mjs', 'publisher/zugang.mjs', 'publisher/lauf.mjs', 'publisher/LIESMICH.md',
    'publisher/kanaele.json', 'supabase/schema.sql', 'supabase/migrations/0023_posting.sql',
    'cms.js', 'cms-logik.js', 'cms.css', 'supabase/migrations/0027_cms.sql',
    'supabase/migrations/0030_cms_masse_snapchat.sql',
  ];
  for (const datei of dateien) {
    assert.equal(/eyJ[A-Za-z0-9_-]{20,}/.test(lesen(datei)), false, datei);
  }
});
