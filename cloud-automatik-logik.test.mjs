import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { cloudLauf, SICHERHEIT_MS } from './cloud-automatik/lauf.mjs';
import { erlaubt } from './api/cloud-automatik.mjs';
import { parseZugangJson, leseZugang } from './publisher/zugang.mjs';

const require = createRequire(import.meta.url);
const A = require('./cloud-automatik-logik.js');
const hier = path.dirname(fileURLToPath(import.meta.url));

const kanaele = [
  { id: 1, schluessel: 'brand-a|instagram|brand-a', marke: 'brand-a', plattform: 'Instagram', plattform_code: 'instagram', handle: 'brand-a', veroeffentlichung: 'official_api', aktiv: true, anschluss: 'aus', automatisch: true, bestaetigt: true },
  { id: 2, schluessel: 'brand-b|tiktok|brand-b', marke: "brand-b", plattform: 'TikTok', plattform_code: 'tiktok', handle: 'brand-b', veroeffentlichung: 'official_api', aktiv: true, anschluss: 'aus', automatisch: true, bestaetigt: true },
  { id: 3, schluessel: 'brand-c|instagram|brand-c', marke: 'brand-c', plattform: 'Instagram', plattform_code: 'instagram', handle: 'brand-c', veroeffentlichung: 'official_api', aktiv: true, anschluss: 'aus', automatisch: true, bestaetigt: true },
  { id: 4, schluessel: 'brand-a|substack|brand-a', marke: 'brand-a', plattform: 'Substack', plattform_code: 'substack', handle: 'brand-a', veroeffentlichung: 'manual', aktiv: true, anschluss: 'aus', automatisch: false, bestaetigt: true },
];

test('brand-c bleibt Englisch, Brand B Deutsch, Slot-Brief ist kein fertiger Beitrag', () => {
  assert.equal(A.spracheFuer('brand-c'), 'en');
  assert.equal(A.spracheFuer("brand-b"), 'de');
  assert.match(A.briefText(kanaele[2], '2026-12-21'), /English/);
  assert.match(A.briefText(kanaele[1], '2026-12-21'), /Deutsch/);
  const brief = { kanal_id: 3, geplant_fuer: A.slotIso('2026-12-21'), status: 'entwurf', freigabe: 'offen', titel: 'Slot-Brief x', text: A.briefText(kanaele[2], '2026-12-21'), medien: [] };
  assert.equal(A.istSlotBrief(brief), true);
  assert.equal(A.istFertigerBeitrag(brief), false);
  assert.equal(A.slotStand(kanaele[2], [brief], '2026-12-21'), 'brief');
});

test('Freigabe-Tor: ohne freigabe oder als Slot-Brief wird nicht gesendet', () => {
  const jetzt = new Date('2026-12-21T20:00:00.000Z');
  assert.equal(A.darfSenden({ freigabe: 'offen', status: 'entwurf', geplant_fuer: '2026-12-21T17:00:00.000Z', text: 'Hallo' }, jetzt).ok, false);
  assert.equal(A.darfSenden({ freigabe: 'freigegeben', status: 'freigegeben', geplant_fuer: '2026-12-21T17:00:00.000Z', text: A.SLOT_MARKE + '\nx', titel: 'Slot-Brief x' }, jetzt).ok, false);
  assert.equal(A.darfSenden({ freigabe: 'freigegeben', status: 'freigegeben', geplant_fuer: '2026-12-21T17:00:00.000Z', text: 'Fertig' }, jetzt).ok, true);
  assert.equal(A.darfSenden({ freigabe: 'freigegeben', status: 'manuell', geplant_fuer: '2026-12-21T17:00:00.000Z', text: 'Fertig' }, jetzt).ok, false);
});

test('Deckung findet Lücken und legt höchstens MAX_BRIEFE an', () => {
  const beitraege = [{
    kanal_id: 1, geplant_fuer: A.slotIso('2026-12-20'), status: 'entwurf', freigabe: 'offen',
    titel: 'Build', text: 'Kurzer Stand', medien: [],
  }];
  const heute = A.deckungFuerTag(kanaele, beitraege, '2026-12-20');
  assert.equal(heute.gefuellt, 1);
  assert.equal(heute.luecke, 3);
  const plan = A.fehlendeSlots(kanaele, beitraege, '2026-12-20', { tage: 7, max: 5 });
  assert.equal(plan.anlegen.length, 5);
  assert.ok(plan.fehlend.length > 5);
});

test('Cloud-Lauf legt Briefe an und sendet nichts ohne Freigabe oder Zugangsdaten', async () => {
  const angelegt = [];
  const db = {
    async kanaele() { return kanaele; },
    async beitraege() { return { zeilen: [], hatPipeline: true }; },
    async briefAnlegen(zeile) {
      angelegt.push(zeile);
      return { id: 100 + angelegt.length, ...zeile, status: 'entwurf', freigabe: 'offen' };
    },
    async laufSchreiben() { return { id: 1 }; },
    async slotMerken() { return true; },
    async stand() { return 28; },
  };
  const pub = {
    async faellige() { return []; },
    async haengende() { return []; },
    async belegen() { return false; },
    async abschliessen() { return false; },
    async merken() {},
  };
  const bericht = await cloudLauf({
    env: { CLOUD_AUTOMATIK_TROCKEN: '' },
    jetzt: new Date('2026-12-20T12:00:00.000Z'),
    db,
    zugang: { kanaele: {}, geheimnisse: [], fehler: '' },
    publisherDbInstanz: pub,
    fetchFn: async () => { throw new Error('kein Netz im Test'); },
  });
  assert.ok(bericht.briefe_angelegt > 0);
  assert.equal(bericht.gesendet, 0);
  assert.ok(angelegt.every((z) => String(z.text).startsWith(A.SLOT_MARKE)));
  assert.ok(angelegt.some((z) => z.sprache === 'en'));
  assert.ok(angelegt.some((z) => z.sprache === 'de'));
});

test('Cloud-Lauf nutzt 110 Sekunden Sicherheitsmarge vor dem Vercel-Limit', () => {
  assert.equal(SICHERHEIT_MS, 110_000);
});

test('Cloud-Lauf belegt keinen Beitrag, wenn weniger als 110 Sekunden Restzeit bleiben', async () => {
  const belegt = [];
  const db = {
    async kanaele() { return kanaele; },
    async beitraege() {
      return {
        zeilen: [{
          id: 301, kanal_id: 1, marke: 'brand-a', plattform_code: 'mastodon',
          geplant_fuer: '2026-12-20T11:00:00.000Z', status: 'freigegeben', freigabe: 'freigegeben',
          titel: '', text: 'Karussell', medien: [],
        }],
        hatPipeline: true,
      };
    },
    async briefAnlegen() { throw new Error('Dispatch darf keine Briefe anlegen'); },
    async laufSchreiben() { return { id: 1 }; },
    async laufAktualisieren() { return true; },
    async slotMerken() { return true; },
    async stand() { return 28; },
  };
  const pub = {
    async faellige() {
      return [{
        id: 301, status: 'freigegeben', freigabe: 'freigegeben',
        geplant_fuer: '2026-12-20T11:00:00.000Z', plattform_code: 'mastodon',
        titel: '', text: 'Karussell', medien: [], zusatz: {}, ergebnis: '', extern_id: '',
        posting_kanaele: {
          schluessel: 'brand-a|mastodon|brand-a', anschluss: 'bereit', automatisch: true,
          bestaetigt: true, veroeffentlichung: 'official_api', handle: 'brand-a', aktiv: true,
        },
      }];
    },
    async haengende() { return []; },
    async belegen(id) { belegt.push(id); return true; },
    async abschliessen() { return true; },
    async merken() {},
  };
  const bericht = await cloudLauf({
    env: { CLOUD_AUTOMATIK_TROCKEN: '' },
    jetzt: new Date('2026-12-20T12:00:00.000Z'),
    teil: 'dispatch',
    db,
    zugang: { kanaele: { 'brand-a|mastodon|brand-a': { token: 'mastodon-token-test', server: 'https://mastodon.social' } }, geheimnisse: [], fehler: '' },
    publisherDbInstanz: pub,
    fetchFn: async () => { throw new Error('Zeitlimit darf nicht senden'); },
    deadlineMs: 109_000,
    jetztMs: () => 0,
  });
  assert.equal(belegt.length, 0);
  assert.equal(bericht.gesendet, 0);
  assert.equal(bericht.zeitlimit_erreicht, true);
});

test('Cloud-Lauf setzt hängende laeuft-Zeilen älter als 15 Minuten auf warnung', async () => {
  const aktualisiert = [];
  const grenzen = [];
  const db = {
    async kanaele() { return kanaele; },
    async beitraege() { return { zeilen: [], hatPipeline: true }; },
    async briefAnlegen() { return { id: 1 }; },
    async laufSchreiben() { return { id: 10 }; },
    async laufAktualisieren(id, zeile) {
      aktualisiert.push({ id, ...zeile });
      return true;
    },
    async haengendeLaeufe(grenzeIso) {
      grenzen.push(grenzeIso);
      return [{ id: 6, status: 'laeuft', gestartet_am: '2026-12-27T05:00:00.000Z' }];
    },
    async slotMerken() { return true; },
    async stand() { return 28; },
  };
  const pub = {
    async faellige() { return []; },
    async haengende() { return []; },
    async belegen() { return false; },
    async abschliessen() { return false; },
    async merken() {},
  };
  await cloudLauf({
    env: { CLOUD_AUTOMATIK_TROCKEN: '' },
    jetzt: new Date('2026-12-27T05:20:00.000Z'),
    teil: 'dispatch',
    db,
    zugang: { kanaele: {}, geheimnisse: [], fehler: '' },
    publisherDbInstanz: pub,
    fetchFn: async () => { throw new Error('kein Netz im Test'); },
  });
  assert.equal(grenzen[0], '2026-12-27T05:05:00.000Z');
  const geheilt = aktualisiert.find((z) => z.id === 6);
  assert.ok(geheilt);
  assert.equal(geheilt.status, 'warnung');
  assert.match(JSON.stringify(geheilt), /Vorheriger Lauf abgebrochen \(Zeitlimit > 15 Min\.\)/);
});

test('Cloud-Lauf heilt hängende Läufe im Trockenlauf nicht und bricht ohne Heil-Funktionen nicht ab', async () => {
  let heilAufrufe = 0;
  const dbTrocken = {
    async kanaele() { return kanaele; },
    async beitraege() { return { zeilen: [], hatPipeline: true }; },
    async briefAnlegen() { return { id: 1 }; },
    async laufSchreiben() { throw new Error('Trockenlauf schreibt keinen Lauf'); },
    async haengendeLaeufe() { heilAufrufe += 1; return [{ id: 6 }]; },
    async laufAktualisieren() { heilAufrufe += 1; return true; },
    async slotMerken() { return true; },
    async stand() { return 28; },
  };
  const pub = {
    async faellige() { return []; },
    async haengende() { return []; },
    async belegen() { return false; },
    async abschliessen() { return false; },
    async merken() {},
  };
  await cloudLauf({
    env: { CLOUD_AUTOMATIK_TROCKEN: 'ja' },
    jetzt: new Date('2026-12-27T05:20:00.000Z'),
    teil: 'dispatch',
    db: dbTrocken,
    zugang: { kanaele: {}, geheimnisse: [], fehler: '' },
    publisherDbInstanz: pub,
    fetchFn: async () => { throw new Error('kein Netz im Test'); },
  });
  assert.equal(heilAufrufe, 0);

  const dbOhneHeil = {
    async kanaele() { return kanaele; },
    async beitraege() { return { zeilen: [], hatPipeline: true }; },
    async briefAnlegen() { return { id: 1 }; },
    async laufSchreiben() { return { id: 11 }; },
    async slotMerken() { return true; },
    async stand() { return 28; },
  };
  const bericht = await cloudLauf({
    env: { CLOUD_AUTOMATIK_TROCKEN: '' },
    jetzt: new Date('2026-12-27T05:20:00.000Z'),
    teil: 'dispatch',
    db: dbOhneHeil,
    zugang: { kanaele: {}, geheimnisse: [], fehler: '' },
    publisherDbInstanz: pub,
    fetchFn: async () => { throw new Error('kein Netz im Test'); },
  });
  assert.equal(bericht.fehler, 0);
});

test('GitHub-Dispatcher läuft alle 30 Minuten und ruft den Cloud-Endpunkt ohne Token-Log auf', () => {
  const yml = fs.readFileSync(path.join(hier, '.github/workflows/cloud-automatik-dispatch.yml'), 'utf8');
  assert.match(yml, /cron:\s*'0,30 \* \* \* \*'/);
  assert.match(yml, /workflow_dispatch:/);
  assert.match(yml, /teil:/);
  assert.match(yml, /dispatch/);
  assert.match(yml, /deckung/);
  assert.match(yml, /alles/);
  assert.match(yml, /group:\s*cloud-automatik-dispatch/);
  assert.match(yml, /cancel-in-progress:\s*false/);
  assert.match(yml, /permissions:\s*\{\}/);
  assert.match(yml, /CLOUD_AUTOMATIK_TOKEN/);
  assert.match(yml, /--fail-with-body/);
  assert.match(yml, /--max-time 320/);
  assert.match(yml, /CONTENT_FACTORY_URL/);
  assert.match(yml, /\/api\/cloud-automatik\?teil=/);
  assert.equal(/echo\s+["']?\$\{?CLOUD_AUTOMATIK_TOKEN/.test(yml), false);
  assert.equal(/curl[^\n]*\s-v\b/.test(yml), false);
  assert.match(yml, /CLOUD_AUTOMATIK_TOKEN is missing/);
  const vercel = JSON.parse(fs.readFileSync(path.join(hier, 'vercel.json'), 'utf8'));
  assert.equal(vercel.crons[0].schedule, '0 5 * * *');
  assert.equal(vercel.crons[0].path, '/api/cloud-automatik?teil=alles');
});

test('Cloud-Lauf dispatched vor den Slot-Briefen und schließt den Start-Lauf ab', async () => {
  const reihenfolge = [];
  const geschrieben = [];
  const aktualisiert = [];
  const angelegt = [];
  const db = {
    async kanaele() { return kanaele; },
    async beitraege() { return { zeilen: [], hatPipeline: true }; },
    async briefAnlegen(zeile) {
      reihenfolge.push('brief');
      angelegt.push(zeile);
      return { id: 100 + angelegt.length, ...zeile, status: 'entwurf', freigabe: 'offen' };
    },
    async laufSchreiben(zeile) {
      geschrieben.push(zeile);
      reihenfolge.push('lauf:' + zeile.status);
      return { id: 9 };
    },
    async laufAktualisieren(id, zeile) {
      aktualisiert.push({ id, ...zeile });
      reihenfolge.push('lauf-ende');
      return true;
    },
    async slotMerken() { return true; },
    async stand() { return 28; },
  };
  const pub = {
    async faellige() { reihenfolge.push('dispatch'); return []; },
    async haengende() { return []; },
    async belegen() { return false; },
    async abschliessen() { return false; },
    async merken() {},
  };
  const bericht = await cloudLauf({
    env: { CLOUD_AUTOMATIK_TROCKEN: '' },
    jetzt: new Date('2026-12-20T12:00:00.000Z'),
    db,
    zugang: { kanaele: {}, geheimnisse: [], fehler: '' },
    publisherDbInstanz: pub,
    fetchFn: async () => { throw new Error('kein Netz im Test'); },
  });
  assert.ok(bericht.briefe_angelegt > 0);
  assert.equal(reihenfolge[0], 'lauf:laeuft');
  assert.ok(reihenfolge.indexOf('dispatch') < reihenfolge.indexOf('brief'));
  assert.equal(reihenfolge.at(-1), 'lauf-ende');
  assert.equal(aktualisiert[0].id, 9);
  assert.equal(aktualisiert[0].status, 'ok');
  assert.equal(geschrieben.length, 1);
});

test('Vercel-Endpunkt ohne Geheimnis ist zu, Zugang-JSON ohne service_role', () => {
  const req = { headers: { get: () => '' } };
  assert.equal(erlaubt(req, {}).status, 503);
  assert.equal(erlaubt(req, { CRON_SECRET: 'abc' }).status, 401);
  const reqOk = { headers: { get: (n) => (n === 'authorization' ? 'Bearer abc' : '') } };
  assert.equal(erlaubt(reqOk, { CRON_SECRET: 'abc' }).ok, true);
  const reqNode = { headers: { authorization: 'Bearer abc' } };
  assert.equal(erlaubt(reqNode, { CRON_SECRET: 'abc' }).ok, true);
  const gelesen = parseZugangJson('{"kanaele":{"brand-b|mastodon|brand-b":{"token":"mastodon-token-test","server":"https://mastodon.social"}}}');
  assert.equal(gelesen.fehler, '');
  assert.equal(gelesen.kanaele['brand-b|mastodon|brand-b'].server, 'https://mastodon.social');
  const leer = leseZugang({});
  assert.deepEqual(leer.kanaele, {});
});

test('Vercel-Bundle für /api/cloud-automatik enthält Publisher und Cloud-Lauf', () => {
  const ignore = fs.readFileSync(path.join(hier, '.vercelignore'), 'utf8');
  const zeilen = ignore.split('\n').map((z) => z.trim()).filter((z) => z && !z.startsWith('#'));
  assert.equal(zeilen.includes('publisher'), false);
  assert.equal(zeilen.includes('publisher/'), false);
  assert.equal(zeilen.includes('cloud-automatik'), false);
  const sql31 = fs.readFileSync(path.join(hier, 'supabase/migrations/0031_slot_brief_praefix.sql'), 'utf8');
  assert.match(sql31, /starts_with\(coalesce\(new\.text, ''\), '\[SLOT-BRIEF Cloud-Automatik\]'\)/);
  assert.equal(sql31.includes("left(coalesce(new.text, ''), 27)"), false);
  assert.equal('[SLOT-BRIEF Cloud-Automatik]'.length, 28);
  const vercel = JSON.parse(fs.readFileSync(path.join(hier, 'vercel.json'), 'utf8'));
  assert.equal(vercel.functions['api/cloud-automatik.mjs'].maxDuration, 300);
  const include = String((vercel.functions && vercel.functions['api/cloud-automatik.mjs'] && vercel.functions['api/cloud-automatik.mjs'].includeFiles) || '');
  for (const teil of ['publisher/**', 'cloud-automatik/**', 'cloud-automatik-logik.js', 'posting-logik.js']) {
    assert.match(include, new RegExp(teil.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  }
  for (const datei of [
    'api/cloud-automatik.mjs',
    'cloud-automatik/lauf.mjs',
    'cloud-automatik/db.mjs',
    'cloud-automatik-logik.js',
    'posting-logik.js',
    'publisher/logik.mjs',
    'publisher/db.mjs',
    'publisher/zugang.mjs',
    'publisher/adapter.mjs',
  ]) {
    assert.equal(fs.existsSync(path.join(hier, datei)), true, datei + ' fehlt');
  }
  const lauf = fs.readFileSync(path.join(hier, 'cloud-automatik/lauf.mjs'), 'utf8');
  assert.match(lauf, /from '\.\.\/publisher\/logik\.mjs'/);
  assert.match(lauf, /from '\.\.\/publisher\/db\.mjs'/);
  assert.match(lauf, /from '\.\.\/publisher\/zugang\.mjs'/);
});

test('Migration 0033 setzt Pipeline bei Freigabe und lässt die Sprache wählbar', () => {
  const sql = fs.readFileSync(path.join(hier, 'supabase/migrations/0033_posting_pipeline_sprache.sql'), 'utf8');
  assert.match(sql, /create or replace function public\.posting_beitrag_cms_pruefen/);
  assert.match(sql, /new\.pipeline := 'freigabe'/);
  assert.equal(sql.includes("if new.freigabe = 'freigegeben' then\n    new.pipeline := old.pipeline;"), false);
  assert.match(sql, /new\.sprache is null or btrim\(new\.sprache\) = ''/);
  assert.match(sql, /new\.sprache not in \('de', 'en'\)/);
  const backfill = sql.split('update public.posting_beitraege')[1] || '';
  const gesetzt = ((backfill.match(/set ([^\n]+)/) || [])[1] || '').trim();
  assert.equal(gesetzt, "pipeline = 'freigabe'");
  assert.match(backfill, /where freigabe = 'freigegeben'/);
  assert.equal(/\bstatus\b/.test(gesetzt), false);
  assert.equal(/\bgeplant_fuer\b/.test(backfill), false);
  assert.equal(sql.includes('alter table public.content_posts'), false);
  const review = fs.readFileSync(path.join(hier, 'review.js'), 'utf8');
  assert.match(review, /update\(\{ freigabe: 'freigegeben', pipeline: 'freigabe' \}\)/);
  const posting = fs.readFileSync(path.join(hier, 'posting-logik.js'), 'utf8');
  assert.match(posting, /function freigabePatch\(\) \{ return \{ freigabe: 'freigegeben', pipeline: 'freigabe' \}; \}/);
});

test('CMS behält den Mac-Planer als Fallback und die Cloud-Dateien ohne Schlüssel', () => {
  const html = fs.readFileSync(path.join(hier, 'content.html'), 'utf8');
  const cms = fs.readFileSync(path.join(hier, 'cms-logik.js'), 'utf8');
  const sql = fs.readFileSync(path.join(hier, 'supabase/migrations/0028_cloud_automatik.sql'), 'utf8');
  assert.match(html, /cloud-automatik-logik\.js/);
  assert.match(html, /content\.js/);
  assert.match(cms, /Mac-Planer \(Fallback\)/);
  assert.match(cms, /Cloud-Automatik/);
  assert.equal(sql.includes('alter table public.content_posts'), false);
  assert.match(sql, /Ohne Freigabe veröffentlicht der Publisher nichts/);
  assert.match(sql, /Slot-Brief ist noch kein fertiger Beitrag/);
  assert.equal(/eyJ[A-Za-z0-9_-]{20,}/.test(fs.readFileSync(path.join(hier, 'cms.js'), 'utf8')), false);
  assert.equal(/eyJ[A-Za-z0-9_-]{20,}/.test(fs.readFileSync(path.join(hier, 'cloud-automatik/lauf.mjs'), 'utf8')), false);
});
