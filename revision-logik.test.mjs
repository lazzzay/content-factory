import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  lauf, parseArgs, RLS_HINWEIS, dateiImManifestOrdner, dateiAusState,
  dateiCacheSchluessel, sichereCliFehler,
} from './scripts/bot-upload-batch.mjs';
import { antwortFuer, zugangPruefen } from './api/bot-revisionen.mjs';

const require = createRequire(import.meta.url);
const R = require('./revision-logik.js');
const hier = path.dirname(fileURLToPath(import.meta.url));

const TOKEN = 't'.repeat(32);
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0xff, 0xd9]);

function beitrag(extra) {
  return Object.assign({
    id: 1,
    kanal_id: 10,
    marke: 'brand-a',
    plattform_code: 'instagram',
    geplant_fuer: '2026-12-24T17:00:00+01:00',
    status: 'entwurf',
    freigabe: 'offen',
    pipeline: 'freigabe',
    format: 'Reel',
    sprache: 'de',
    titel: 'Hook',
    text: 'Text',
    medien: [{ art: 'video', url: 'https://cdn.example.test/a.mp4' }],
    zusatz: {},
    aenderung_notiz: '',
    qc_notiz: '',
  }, extra || {});
}

test('istUeberarbeitung erkennt den Review-Swipe ohne eigenen DB-Wert', () => {
  assert.equal(R.istUeberarbeitung(beitrag({ pipeline: 'entwurf', aenderung_notiz: 'Hook stärker' })), true);
  assert.equal(R.istUeberarbeitung(beitrag({ pipeline: 'entwurf', aenderung_notiz: '  ' })), false);
  assert.equal(R.istUeberarbeitung(beitrag({ pipeline: 'freigabe', aenderung_notiz: 'Hook stärker' })), false);
  assert.equal(R.istUeberarbeitung(beitrag({ status: 'freigegeben', freigabe: 'freigegeben', pipeline: 'entwurf', aenderung_notiz: 'x' })), false);
  assert.equal(R.istUeberarbeitung(beitrag({
    pipeline: 'entwurf', aenderung_notiz: 'x', text: '[SLOT-BRIEF Cloud-Automatik] bitte füllen',
  })), false);
});

test('istOffenReview folgt der Morgen-Queue', () => {
  assert.equal(R.istOffenReview(beitrag()), true);
  assert.equal(R.istOffenReview(beitrag({ pipeline: 'pruefung' })), true);
  assert.equal(R.istOffenReview(beitrag({ pipeline: 'entwurf' })), false);
  assert.equal(R.istOffenReview(beitrag({ medien: [] })), false);
  assert.equal(R.istOffenReview(beitrag({ medien: [] }), { auchOhneMedien: true }), true);
  assert.equal(R.istOffenReview(beitrag({ freigabe: 'freigegeben', status: 'freigegeben' })), false);
});

test('brandKpis zählt je Marke und Aliase', () => {
  const liste = [
    beitrag({ id: 1, marke: 'brand-a' }),
    beitrag({ id: 2, marke: "brand-b", pipeline: 'entwurf', aenderung_notiz: 'Kürzer' }),
    beitrag({ id: 3, marke: 'brand-c', status: 'manuell', freigabe: 'freigegeben', geplant_fuer: '2026-12-25T10:00:00+01:00' }),
    beitrag({ id: 4, marke: 'brand-a', status: 'veroeffentlicht', freigabe: 'freigegeben' }),
    beitrag({ id: 5, marke: 'brand-a', status: 'freigegeben', freigabe: 'freigegeben' }),
  ];
  const k = R.brandKpis(liste);
  assert.equal(k.Alle.offen, 1);
  assert.equal(k.Alle.ueberarbeitung, 1);
  assert.equal(k.Alle.freigegeben, 2);
  assert.equal(k['brand-a'].freigegeben, 1);
  assert.equal(k.Alle.geplant, 2);
  assert.equal(k.Alle.veroeffentlicht, 1);
  assert.equal(k['brand-a'].offen, 1);
  assert.equal(k['brand-b'].ueberarbeitung, 1);
  assert.equal(k['brand-c'].geplant, 1);
  assert.equal(k['brand-a'].veroeffentlicht, 1);
  assert.equal(R.markeNorm('brand-b'), "brand-b");
  assert.equal(R.markeNorm('brand-c'), 'brand-c');
  assert.equal(R.markeNorm('brand-a'), 'brand-a');
  assert.equal(R.markeNorm('unknown-brand'), '');
});

test('revisionListe filtert, sortiert und liefert Bot-Felder', () => {
  const kanaele = [{ id: 10, schluessel: 'brand-a|instagram|brand-a', handle: 'brand-a', plattform_code: 'instagram' }];
  const liste = [
    beitrag({ id: 2, pipeline: 'entwurf', aenderung_notiz: 'Caption anpassen', geplant_fuer: '2026-12-26T10:00:00+01:00', zusatz: { extern_key: 'b' } }),
    beitrag({ id: 1, pipeline: 'entwurf', aenderung_notiz: 'Hook stärker', geplant_fuer: '2026-12-24T10:00:00+01:00', qc_notiz: 'Licht' }),
    beitrag({ id: 3, marke: "brand-b", pipeline: 'entwurf', aenderung_notiz: 'Ton' }),
  ];
  const rev = R.revisionListe(liste, kanaele, { bereich: 'ueberarbeitung', marke: 'brand-a' });
  assert.equal(rev.length, 2);
  assert.equal(rev[0].id, 1);
  assert.equal(rev[0].aenderung_notiz, 'Hook stärker');
  assert.equal(rev[0].qc_notiz, 'Licht');
  assert.equal(rev[0].kanal_schluessel, 'brand-a|instagram|brand-a');
  assert.equal(rev[0].handle, 'brand-a');
  assert.equal(rev[1].extern_key, 'b');
  assert.equal(R.revisionListe(liste, kanaele, { marke: 'brand-b' }).length, 1);
});

test('manifestPruefen normalisiert und lehnt Traversal sowie fremde MIME ab', () => {
  const ok = R.manifestPruefen({
    marke: 'brand-b',
    beitraege: [{
      key: 'brand-b-1',
      plattform_code: 'instagram',
      text: 'Hallo',
      dateien: [{ pfad: 'clip.mp4' }],
    }],
  });
  assert.equal(ok.ok, true);
  assert.equal(ok.manifest.bucket, 'social-media');
  assert.equal(ok.manifest.marke, "brand-b");
  assert.equal(ok.manifest.beitraege[0].dateien[0].mimeType, 'video/mp4');
  assert.equal(ok.manifest.beitraege[0].sprache, 'de');
  const schlecht = R.manifestPruefen({
    marke: 'unbekannt',
    beitraege: [{ key: 'x', plattform_code: 'instagram', text: 'x', dateien: [{ pfad: '../geheim.mp4', mimeType: 'application/pdf' }] }],
  });
  assert.equal(schlecht.ok, false);
  assert.equal(schlecht.fehler.some((f) => /Marke/.test(f)), true);
  assert.equal(schlecht.fehler.some((f) => /\.\./.test(f)), true);
  assert.equal(schlecht.fehler.some((f) => /MIME/.test(f)), true);
  const trial = R.manifestPruefen({
    marke: 'brand-a',
    beitraege: [{
      key: 'trial-1',
      plattform_code: 'instagram',
      text: 'Trial',
      dateien: [{ pfad: 'clip.mp4' }],
      zusatz: { trial_reel: true, trial_params: { graduation_strategy: 'manual' } },
    }],
  });
  assert.equal(trial.ok, true);
  assert.equal(trial.manifest.beitraege[0].zusatz.trial_reel, true);
  assert.deepEqual(trial.manifest.beitraege[0].zusatz.trial_params, { graduation_strategy: 'MANUAL' });
});

function tempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'bot-upload-'));
}

function manifestSchreiben(dir, extra) {
  fs.writeFileSync(path.join(dir, 'clip.jpg'), JPEG);
  const manifest = Object.assign({
    version: 1,
    marke: 'brand-a',
    bucket: 'social-media',
    beitraege: [{
      key: 'brand-a-1',
      kanalSchluessel: 'brand-a|instagram|brand-a',
      plattform_code: 'instagram',
      text: 'Hallo Reel',
      geplant_fuer: '2026-12-28T18:00:00+01:00',
      dateien: [{ pfad: 'clip.jpg', mimeType: 'image/jpeg' }],
    }],
  }, extra || {});
  const p = path.join(dir, 'cms-upload-manifest.json');
  fs.writeFileSync(p, JSON.stringify(manifest));
  return p;
}

test('parseArgs liest die CLI-Flags', () => {
  const a = parseArgs(['--manifest', 'm.json', '--dry-run', '--only-upload', '--bucket', 'posting-medien']);
  assert.equal(a.manifest, 'm.json');
  assert.equal(a.dryRun, true);
  assert.equal(a.onlyUpload, true);
  assert.equal(a.bucket, 'posting-medien');
});

test('Dry-Run prüft Dateien ohne Netz und ohne Token', async () => {
  const dir = tempDir();
  const manifest = manifestSchreiben(dir);
  let netz = 0;
  const bericht = await lauf({
    args: { manifest, dryRun: true },
    env: {},
    fetchFn: async () => { netz += 1; throw new Error('kein Netz'); },
    log: () => {},
  });
  assert.equal(netz, 0);
  assert.equal(bericht.dryRun, true);
  assert.equal(bericht.dateien[0].route, 'direkt');
  assert.equal(bericht.dateien[0].sha256.length, 64);
});

test('fehlendes Token bricht live geschlossen ab', async () => {
  const dir = tempDir();
  const manifest = manifestSchreiben(dir);
  await assert.rejects(() => lauf({
    args: { manifest, onlyUpload: true },
    env: {},
    fetchFn: async () => { throw new Error('kein Netz'); },
  }), /BOT_MEDIA_UPLOAD_TOKEN/);
});

test('ungültiges Manifest bricht vor dem Upload ab', async () => {
  const dir = tempDir();
  const p = path.join(dir, 'cms-upload-manifest.json');
  fs.writeFileSync(p, JSON.stringify({ beitraege: [{ key: 'x', plattform_code: 'instagram', text: 'x', dateien: [{ pfad: '../x.jpg' }] }] }));
  await assert.rejects(() => lauf({ args: { manifest: p, dryRun: true }, env: {} }), /\.\./);
});

test('Direkt-Upload, Hash-Skip und Resume nach Teilfehler', async () => {
  const dir = tempDir();
  const manifest = manifestSchreiben(dir);
  const aufrufe = [];
  const medium = { art: 'bild', url: 'https://cdn.example.test/clip.jpg', name: 'clip.jpg', mimeType: 'image/jpeg' };
  const fetchFn = async (url, init) => {
    aufrufe.push({ url, init });
    return {
      ok: true,
      status: 200,
      text: async () => JSON.stringify({
        bucket: 'social-media', path: 'bot/brand-a/clip.jpg', pfad: 'bot/brand-a/clip.jpg',
        mimeType: 'image/jpeg', art: 'bild', publicUrl: medium.url, medium,
      }),
    };
  };
  const env = { BOT_MEDIA_UPLOAD_TOKEN: TOKEN };
  const erst = await lauf({
    args: { manifest, onlyUpload: true, state: path.join(dir, 'stand.json') },
    env, fetchFn, log: () => {},
  });
  assert.equal(erst.dateien[0].uebersprungen, false);
  assert.equal(aufrufe.length, 1);
  const body = JSON.parse(aufrufe[0].init.body);
  assert.equal(body.bucket, 'social-media');
  assert.equal(body.marke, 'brand-a');
  assert.equal(typeof body.inhaltBase64, 'string');
  assert.equal(aufrufe[0].init.headers.Authorization.includes(TOKEN), true);

  const zweit = await lauf({
    args: { manifest, onlyUpload: true, state: path.join(dir, 'stand.json') },
    env, fetchFn, log: () => {},
  });
  assert.equal(zweit.dateien[0].uebersprungen, true);
  assert.equal(aufrufe.length, 1);

  const dir2 = tempDir();
  const man2 = manifestSchreiben(dir2);
  let n = 0;
  await assert.rejects(() => lauf({
    args: { manifest: man2, onlyUpload: true, state: path.join(dir2, 'stand.json') },
    env,
    fetchFn: async () => {
      n += 1;
      if (n === 1) {
        return { ok: true, status: 200, text: async () => JSON.stringify({ medium, pfad: 'bot/x.jpg', publicUrl: medium.url }) };
      }
      throw new Error('sollte nicht nochmal hochladen');
    },
    log: () => {},
  }).then(async (bericht) => {
    assert.equal(bericht.dateien[0].medium.url, medium.url);
    const resume = await lauf({
      args: { manifest: man2, onlyUpload: true, state: path.join(dir2, 'stand.json') },
      env,
      fetchFn: async () => { throw new Error('Resume darf nicht hochladen'); },
      log: () => {},
    });
    assert.equal(resume.dateien[0].uebersprungen, true);
    throw new Error('weiter');
  }), /weiter/);
});

test('große Datei nimmt den signierten Drei-Schritt-Weg', async () => {
  const dir = tempDir();
  fs.writeFileSync(path.join(dir, 'clip.jpg'), JPEG);
  const gross = Buffer.alloc(MAX_SAFE());
  JPEG.copy(gross);
  fs.writeFileSync(path.join(dir, 'gross.jpg'), gross);
  const p = path.join(dir, 'cms-upload-manifest.json');
  fs.writeFileSync(p, JSON.stringify({
    marke: 'brand-c',
    beitraege: [{ key: 'c1', plattform_code: 'instagram', text: 'x', dateien: [{ pfad: 'gross.jpg' }] }],
  }));
  const schritte = [];
  const medium = { art: 'bild', url: 'https://cdn.example.test/g.jpg', name: 'gross.jpg', mimeType: 'image/jpeg' };
  await lauf({
    args: { manifest: p, onlyUpload: true },
    env: { BOT_MEDIA_UPLOAD_TOKEN: TOKEN },
    fetchFn: async (url, init) => {
      if (String(url).includes('/api/bot-media-upload')) {
        const body = JSON.parse(init.body);
        schritte.push(body.modus || 'direkt');
        if (body.modus === 'signiert') {
          return { ok: true, status: 200, text: async () => JSON.stringify({ signedUploadUrl: 'https://upload.example.test/put', pfad: 'bot/brand-c/g.jpg', token: 'sig' }) };
        }
        return { ok: true, status: 200, text: async () => JSON.stringify({ medium, pfad: 'bot/brand-c/g.jpg', publicUrl: medium.url }) };
      }
      schritte.push('put');
      assert.equal(init.method, 'PUT');
      assert.equal(init.headers['Content-Type'], 'image/jpeg');
      return { ok: true, status: 200, text: async () => '' };
    },
    log: () => {},
  });
  assert.deepEqual(schritte, ['signiert', 'put', 'bestaetigen']);
});

function MAX_SAFE() {
  return R.MAX_DIREKT_BYTES + 32;
}

test('Nicht-Entwurf wird nicht überschrieben, 403 zeigt auf --only-upload', async () => {
  const dir = tempDir();
  const manifest = manifestSchreiben(dir);
  const env = {
    BOT_MEDIA_UPLOAD_TOKEN: TOKEN,
    POSTING_URL: 'https://example.supabase.co',
    POSTING_ANON_KEY: 'anon',
    POSTING_EMAIL: 'technik@example.test',
    POSTING_PASSWORT: 'geheim',
  };
  const medium = { art: 'bild', url: 'https://cdn.example.test/clip.jpg', name: 'clip.jpg', mimeType: 'image/jpeg' };
  const bericht = await lauf({
    args: { manifest, state: path.join(dir, 's.json') },
    env,
    fetchFn: async (url, init) => {
      const u = String(url);
      if (u.includes('/api/bot-media-upload')) {
        return { ok: true, status: 200, text: async () => JSON.stringify({ medium, pfad: 'bot/x.jpg', publicUrl: medium.url }) };
      }
      if (u.includes('/auth/v1/token')) {
        return { ok: true, status: 200, text: async () => JSON.stringify({ access_token: 'user-token' }) };
      }
      if (u.includes('/posting_beitraege') && (!init || init.method === 'GET' || !init.method)) {
        return {
          ok: true, status: 200,
          text: async () => JSON.stringify([{ id: 9, status: 'freigegeben', freigabe: 'freigegeben', medien: [], zusatz: { extern_key: 'brand-a-1' } }]),
        };
      }
      return { ok: true, status: 200, text: async () => '[]' };
    },
    log: () => {},
  });
  assert.equal(bericht.beitraege[0].aktion, 'uebersprungen');

  await assert.rejects(() => lauf({
    args: { manifest, state: path.join(dir, 's2.json') },
    env,
    fetchFn: async (url) => {
      const u = String(url);
      if (u.includes('/api/bot-media-upload')) {
        return { ok: true, status: 200, text: async () => JSON.stringify({ medium, pfad: 'bot/x.jpg', publicUrl: medium.url }) };
      }
      if (u.includes('/auth/v1/token')) {
        return { ok: true, status: 200, text: async () => JSON.stringify({ access_token: 'user-token' }) };
      }
      return { ok: false, status: 403, text: async () => JSON.stringify({ message: 'Das technische Konto legt nur Slot-Briefe der Cloud-Automatik an' }) };
    },
    log: () => {},
  }), (err) => {
    assert.match(err.message, /--only-upload/);
    assert.equal(err.message.includes(TOKEN), false);
    assert.equal(err.message.includes('geheim'), false);
    return true;
  });
  assert.match(RLS_HINWEIS, /--only-upload/);
});

test('bot-revisionen: 405, 503, 401 und Filter', async () => {
  const envLeer = {};
  const r405 = await antwortFuer({ method: 'POST', headers: {}, url: '/api/bot-revisionen' }, { BOT_REVISION_TOKEN: TOKEN });
  assert.equal(r405.status, 405);
  assert.equal(r405.headers.Allow, 'GET');

  const r503 = await antwortFuer({ method: 'GET', headers: { authorization: 'Bearer ' + TOKEN }, url: '/api/bot-revisionen' }, envLeer);
  assert.equal(r503.status, 503);

  const r401 = await antwortFuer({ method: 'GET', headers: { authorization: 'Bearer ' + 'x'.repeat(32) }, url: '/api/bot-revisionen' }, { BOT_REVISION_TOKEN: TOKEN });
  assert.equal(r401.status, 401);

  const fallback = zugangPruefen({ headers: { 'x-bot-upload-token': TOKEN } }, { BOT_MEDIA_UPLOAD_TOKEN: TOKEN });
  assert.equal(fallback.ok, true);

  const kanaele = [{ id: 10, schluessel: 'brand-a|instagram|brand-a', handle: 'brand-a', plattform_code: 'instagram', marke: 'brand-a' }];
  const posts = [
    beitrag({ id: 1, pipeline: 'entwurf', aenderung_notiz: 'Hook stärker' }),
    beitrag({ id: 2, marke: "brand-b", pipeline: 'freigabe' }),
  ];
  const env = {
    BOT_REVISION_TOKEN: TOKEN,
    POSTING_URL: 'https://example.supabase.co',
    POSTING_ANON_KEY: 'anon',
    POSTING_EMAIL: 'technik@example.test',
    POSTING_PASSWORT: 'geheim',
  };
  const ok = await antwortFuer(
    { method: 'GET', headers: { authorization: 'Bearer ' + TOKEN }, url: '/api/bot-revisionen?marke=brand-a&bereich=ueberarbeitung' },
    env,
    async (url) => {
      const u = String(url);
      if (u.includes('/auth/v1/token')) return { ok: true, status: 200, text: async () => JSON.stringify({ access_token: 'abc' }) };
      if (u.includes('posting_kanaele')) return { ok: true, status: 200, text: async () => JSON.stringify(kanaele) };
      return { ok: true, status: 200, text: async () => JSON.stringify(posts) };
    },
    () => new Date('2026-12-23T06:00:00Z'),
  );
  assert.equal(ok.status, 200);
  assert.equal(ok.body.ok, true);
  assert.equal(ok.body.bereich, 'ueberarbeitung');
  assert.equal(ok.body.marke, 'brand-a');
  assert.equal(ok.body.anzahl, 1);
  assert.equal(ok.body.eintraege[0].aenderung_notiz, 'Hook stärker');
  assert.equal(ok.body.kpis.Alle.ueberarbeitung, 1);
  assert.equal(JSON.stringify(ok.body).includes(TOKEN), false);
});

test('revision-logik.js ist UMD und lädt in Node', () => {
  const src = fs.readFileSync(path.join(hier, 'revision-logik.js'), 'utf8');
  assert.match(src, /RevisionLogik/);
  assert.equal(typeof R.manifestPruefen, 'function');
});

test('markeGueltig lehnt Prototype-Schlüssel ab und die API antwortet 400', async () => {
  assert.equal(R.markeGueltig('__proto__'), false);
  assert.equal(R.markeGueltig('constructor'), false);
  assert.equal(R.markeGueltig('toString'), false);
  assert.equal(R.markeNorm('__proto__'), '');
  assert.equal(R.markeNorm('constructor'), '');
  assert.equal(R.markeNorm('toString'), '');
  const env = { BOT_REVISION_TOKEN: TOKEN };
  for (const marke of ['__proto__', 'constructor', 'toString']) {
    const antwort = await antwortFuer(
      { method: 'GET', headers: { authorization: 'Bearer ' + TOKEN }, url: '/api/bot-revisionen?marke=' + encodeURIComponent(marke) },
      env,
      async () => { throw new Error('kein Netz'); },
    );
    assert.equal(antwort.status, 400);
  }
});

test('manifestPruefen lehnt unbekannte Marken für den Upload ab', () => {
  const schlecht = R.manifestPruefen({
    marke: 'unknown-brand',
    beitraege: [{ key: 'a1', plattform_code: 'instagram', text: 'x', dateien: [{ pfad: 'clip.jpg' }] }],
  });
  assert.equal(schlecht.ok, false);
  assert.equal(schlecht.fehler.some((f) => /Marke/.test(f)), true);
});

test('plattformFormatAnzeige zeigt TikTok nur einmal', () => {
  assert.equal(R.plattformFormatAnzeige('TikTok', 'TikTok'), 'TikTok');
  assert.equal(R.plattformFormatAnzeige('Instagram', 'Reel'), 'Instagram · Reel');
});

test('Symlink im Manifest-Ordner wird abgelehnt', async () => {
  const dir = tempDir();
  const aussen = path.join(os.tmpdir(), 'bot-upload-aussen-' + Date.now() + '.jpg');
  fs.writeFileSync(aussen, JPEG);
  fs.symlinkSync(aussen, path.join(dir, 'clip.jpg'));
  const p = path.join(dir, 'cms-upload-manifest.json');
  fs.writeFileSync(p, JSON.stringify({
    marke: 'brand-a',
    beitraege: [{ key: 's1', plattform_code: 'instagram', text: 'x', dateien: [{ pfad: 'clip.jpg', mimeType: 'image/jpeg' }] }],
  }));
  assert.throws(() => dateiImManifestOrdner(dir, 'clip.jpg'), /Symbolische Links/);
  await assert.rejects(() => lauf({ args: { manifest: p, dryRun: true }, env: {} }), /Symbolische Links/);
});

test('State-Cache ist an den Bucket gebunden', () => {
  const hash = 'abc';
  const stand = {
    dateien: {
      [hash]: { medium: { url: 'https://alt.test/a.jpg' }, bucket: 'posting-medien', sha256: hash },
    },
  };
  assert.equal(dateiAusState(stand, 'social-media', hash), null);
  assert.equal(dateiAusState(stand, 'posting-medien', hash).medium.url, 'https://alt.test/a.jpg');
  stand.dateien[dateiCacheSchluessel('social-media', hash)] = {
    medium: { url: 'https://neu.test/a.jpg' }, bucket: 'social-media', sha256: hash,
  };
  assert.equal(dateiAusState(stand, 'social-media', hash).medium.url, 'https://neu.test/a.jpg');
});

test('CLI-Fehler schwärzt den Roh-Token', () => {
  const token = 'geheim-token-' + 'x'.repeat(24);
  const text = sichereCliFehler('Fehler mit ' + token + ' und Bearer abc.def', { BOT_MEDIA_UPLOAD_TOKEN: token });
  assert.equal(text.includes(token), false);
  assert.match(text, /\[entfernt\]/);
  assert.match(text, /Bearer \[entfernt\]/);
});

test('review.js und cms.js signieren https-URLs nicht in posting-medien', () => {
  const review = fs.readFileSync(path.join(hier, 'review.js'), 'utf8');
  const cms = fs.readFileSync(path.join(hier, 'cms.js'), 'utf8');
  const posting = fs.readFileSync(path.join(hier, 'posting.js'), 'utf8');
  assert.match(review, /m\.url && \/\^https:\\\/\\\/\/\.test\(String\(m\.url\)\)/);
  assert.match(cms, /m\.url && \/\^https:\\\/\\\/\/\.test\(String\(m\.url\)\)/);
  assert.match(review, /if \(m\.url && \/\^https:\\\/\\\/\/\.test\(String\(m\.url\)\)\) return m\.url;/);
  assert.match(cms, /if \(m\.url && \/\^https:\\\/\\\/\/\.test\(String\(m\.url\)\)\) return m\.url;/);
  assert.match(posting, /hatHttps/);
  assert.match(cms, /setTimeout\(\(\) => URL\.revokeObjectURL\(href\), 10000\)/);
  assert.match(cms, /markeNorm/);
});
