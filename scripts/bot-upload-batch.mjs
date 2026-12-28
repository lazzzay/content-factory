#!/usr/bin/env node
/* Idempotenter Batch-Upload gegen POST /api/bot-media-upload (Vertrag PR #82).
   Kein service_role. Token kommt nur aus BOT_MEDIA_UPLOAD_TOKEN und wird nie geloggt. */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const R = require('../revision-logik.js');

export const STANDARD_API = 'https://content-factory.example';
export const MAX_DIREKT_BYTES = R.MAX_DIREKT_BYTES;
export const RLS_HINWEIS = 'Das technische Konto darf posting_beitraege weder als normalen Entwurf anlegen noch medien ändern. '
  + 'INSERT nur für Gründer oder Slot-Briefe, UPDATE des technischen Kontos setzt medien zurück. '
  + 'Bitte --only-upload nutzen und die Medien danach im CMS als Gründer verknüpfen.';

const MIME_ZU_ART = {
  'image/jpeg': 'bild', 'image/png': 'bild', 'image/webp': 'bild', 'image/gif': 'bild',
  'video/mp4': 'video', 'video/quicktime': 'video', 'video/webm': 'video',
};

export function parseArgs(argv) {
  const args = Array.isArray(argv) ? argv.slice() : [];
  const out = {
    manifest: '',
    dryRun: false,
    state: '',
    apiUrl: '',
    bucket: '',
    onlyUpload: false,
    out: '',
    hilfe: false,
  };
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--help' || a === '-h') out.hilfe = true;
    else if (a === '--dry-run') out.dryRun = true;
    else if (a === '--only-upload') out.onlyUpload = true;
    else if (a === '--manifest') out.manifest = args[++i] || '';
    else if (a === '--state') out.state = args[++i] || '';
    else if (a === '--api-url') out.apiUrl = args[++i] || '';
    else if (a === '--bucket') out.bucket = args[++i] || '';
    else if (a === '--out') out.out = args[++i] || '';
    else if (a.startsWith('--manifest=')) out.manifest = a.slice(11);
    else if (a.startsWith('--state=')) out.state = a.slice(8);
    else if (a.startsWith('--api-url=')) out.apiUrl = a.slice(10);
    else if (a.startsWith('--bucket=')) out.bucket = a.slice(9);
    else if (a.startsWith('--out=')) out.out = a.slice(6);
    else throw new Error('Unbekanntes Argument: ' + a);
  }
  return out;
}

export function dateiCacheSchluessel(bucket, hash) {
  return String(bucket || '') + ':' + String(hash || '');
}

export function dateiAusState(stand, bucket, hash) {
  const dateien = (stand && stand.dateien) || {};
  const key = dateiCacheSchluessel(bucket, hash);
  if (dateien[key] && dateien[key].medium) return dateien[key];
  const alt = dateien[hash];
  if (alt && alt.medium && alt.bucket === bucket) return alt;
  return null;
}

export function dateiImManifestOrdner(basisDir, relPfad, fsApi = fs) {
  const abs = path.resolve(basisDir, relPfad);
  let st;
  try { st = fsApi.lstatSync(abs); }
  catch { throw new Error('Datei fehlt: ' + relPfad); }
  if (st.isSymbolicLink()) throw new Error('Symbolische Links sind nicht erlaubt: ' + relPfad);
  if (!st.isFile()) throw new Error('Keine reguläre Datei: ' + relPfad);
  const realBasis = fsApi.realpathSync(basisDir);
  const realAbs = fsApi.realpathSync(abs);
  if (!realAbs.startsWith(realBasis + path.sep)) {
    throw new Error('Dateipfad verlässt den Manifest-Ordner: ' + relPfad);
  }
  return { abs, realAbs, stat: st };
}

export function sichereCliFehler(roh, env = process.env) {
  let msg = String(roh == null ? '' : roh).replace(/bearer\s+\S+/gi, 'Bearer [entfernt]');
  const token = String((env && env.BOT_MEDIA_UPLOAD_TOKEN) || '');
  if (token) msg = msg.split(token).join('[entfernt]');
  return msg;
}

export function sha256Datei(absPfad, fsApi = fs) {
  const hash = crypto.createHash('sha256');
  hash.update(fsApi.readFileSync(absPfad));
  return hash.digest('hex');
}

export function atomarSchreiben(ziel, inhalt, fsApi = fs) {
  const tmp = ziel + '.tmp-' + process.pid + '-' + Date.now();
  fsApi.writeFileSync(tmp, inhalt);
  fsApi.renameSync(tmp, ziel);
}

export function stateLaden(statePfad, fsApi = fs) {
  if (!statePfad || !fsApi.existsSync(statePfad)) {
    return { version: 1, dateien: {}, beitraege: {} };
  }
  const roh = JSON.parse(fsApi.readFileSync(statePfad, 'utf8'));
  return {
    version: 1,
    dateien: roh && typeof roh.dateien === 'object' && roh.dateien ? roh.dateien : {},
    beitraege: roh && typeof roh.beitraege === 'object' && roh.beitraege ? roh.beitraege : {},
  };
}

export function stateSpeichern(statePfad, stand, fsApi = fs) {
  atomarSchreiben(statePfad, JSON.stringify(stand, null, 2) + '\n', fsApi);
}

function tokenSauber(wert) {
  return String(wert || '').trim();
}

function logSicher(log, text, geheim) {
  const msg = String(text || '');
  if (geheim && msg.includes(geheim)) {
    log(msg.split(geheim).join('[entfernt]'));
    return;
  }
  log(msg.replace(/bearer\s+\S+/gi, 'Bearer [entfernt]'));
}

function mimeMax(mime) {
  if (R.BILD_MIME.includes(mime)) return R.MAX_BILD_BYTES;
  if (R.VIDEO_MIME.includes(mime)) return R.MAX_VIDEO_BYTES;
  return 0;
}

function markeFuerUpload(marke) {
  const n = R.markeNorm(marke);
  if (n === "brand-b") return 'brand-b';
  if (n === 'brand-c') return 'brand-c';
  if (n === 'brand-a') return 'brand-a';
  return '';
}

function mediumSchluessel(medium) {
  if (!medium) return '';
  return [medium.sha256 || '', medium.pfad || '', medium.url || '', medium.name || ''].join('|');
}

function medienZusammenfuehren(alt, neu) {
  const liste = Array.isArray(alt) ? alt.slice() : [];
  for (const m of neu || []) {
    if (!m) continue;
    const hash = m.sha256 || '';
    const idx = liste.findIndex((x) => (hash && x && x.sha256 === hash)
      || (m.pfad && x && x.pfad === m.pfad)
      || (m.url && x && x.url === m.url));
    if (idx >= 0) liste[idx] = Object.assign({}, liste[idx], m);
    else liste.push(m);
  }
  return liste.slice(0, 10);
}

function hashInMedien(medien, hash) {
  return (Array.isArray(medien) ? medien : []).some((m) => m && m.sha256 === hash);
}

function mediumFuerDb(medium, bucket, pfad) {
  if (!medium) return null;
  if (bucket === 'social-media') {
    const out = {
      art: medium.art,
      url: medium.url,
      name: medium.name,
      mimeType: medium.mimeType,
    };
    /* posting_medien_pruefen verlangt pfad. Die öffentliche url bleibt die Anzeige. */
    if (medium.pfad || pfad) out.pfad = medium.pfad || pfad;
    if (medium.sha256) out.sha256 = medium.sha256;
    return out;
  }
  const out = {
    art: medium.art,
    pfad: medium.pfad || pfad,
    name: medium.name,
    mimeType: medium.mimeType,
  };
  if (medium.sha256) out.sha256 = medium.sha256;
  return out;
}

async function jsonAntwort(res) {
  const text = await res.text();
  let body = null;
  try { body = text ? JSON.parse(text) : null; } catch { body = { roh: text.slice(0, 180) }; }
  return { ok: res.ok, status: res.status, body };
}

export async function dateiHochladen({
  fetchFn, apiUrl, token, bucket, marke, dateiname, mimeType, bytes, log,
}) {
  const sizeBytes = bytes.length;
  const basis = String(apiUrl || STANDARD_API).replace(/\/$/, '');
  const kopf = {
    Authorization: 'Bearer ' + token,
    'Content-Type': 'application/json',
    Accept: 'application/json',
  };
  if (sizeBytes <= MAX_DIREKT_BYTES) {
    const res = await fetchFn(basis + '/api/bot-media-upload', {
      method: 'POST',
      headers: kopf,
      body: JSON.stringify({
        bucket, marke, mimeType, dateiname, inhaltBase64: bytes.toString('base64'),
      }),
    });
    const antwort = await jsonAntwort(res);
    if (!antwort.ok) {
      const fehler = new Error('Upload fehlgeschlagen (HTTP ' + antwort.status + ')');
      fehler.status = antwort.status;
      throw fehler;
    }
    return antwort.body;
  }
  const sig = await fetchFn(basis + '/api/bot-media-upload', {
    method: 'POST',
    headers: kopf,
    body: JSON.stringify({
      modus: 'signiert', bucket, marke, mimeType, dateiname, sizeBytes,
    }),
  });
  const sigAnt = await jsonAntwort(sig);
  if (!sigAnt.ok || !sigAnt.body || !sigAnt.body.signedUploadUrl) {
    const fehler = new Error('Signierte Upload-URL fehlgeschlagen (HTTP ' + sigAnt.status + ')');
    fehler.status = sigAnt.status;
    throw fehler;
  }
  const put = await fetchFn(sigAnt.body.signedUploadUrl, {
    method: 'PUT',
    headers: { 'Content-Type': mimeType },
    body: bytes,
  });
  if (!put.ok) {
    const fehler = new Error('PUT auf die signierte URL fehlgeschlagen (HTTP ' + put.status + ')');
    fehler.status = put.status;
    throw fehler;
  }
  const best = await fetchFn(basis + '/api/bot-media-upload', {
    method: 'POST',
    headers: kopf,
    body: JSON.stringify({
      modus: 'bestaetigen',
      bucket,
      mimeType,
      dateiname,
      pfad: sigAnt.body.pfad || sigAnt.body.path,
    }),
  });
  const bestAnt = await jsonAntwort(best);
  if (!bestAnt.ok) {
    const fehler = new Error('Bestätigung fehlgeschlagen (HTTP ' + bestAnt.status + ')');
    fehler.status = bestAnt.status;
    throw fehler;
  }
  if (typeof log === 'function') log('Große Datei bestätigt: ' + dateiname);
  return bestAnt.body;
}

async function supabaseAnmelden({ fetchFn, env }) {
  const url = String(env.POSTING_URL || '').replace(/\/$/, '');
  const anon = String(env.POSTING_ANON_KEY || '').trim();
  const email = String(env.POSTING_EMAIL || '').trim();
  const passwort = String(env.POSTING_PASSWORT || '');
  if (!url || !anon || !email || !passwort) {
    const fehler = new Error('POSTING_URL, POSTING_ANON_KEY, POSTING_EMAIL und POSTING_PASSWORT fehlen. ' + RLS_HINWEIS);
    fehler.status = 503;
    throw fehler;
  }
  const res = await fetchFn(url + '/auth/v1/token?grant_type=password', {
    method: 'POST',
    headers: { apikey: anon, 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ email, password: passwort }),
  });
  const antwort = await jsonAntwort(res);
  if (!antwort.ok || !antwort.body || !antwort.body.access_token) {
    const fehler = new Error('Anmeldung am technischen Konto fehlgeschlagen (HTTP ' + antwort.status + '). ' + RLS_HINWEIS);
    fehler.status = antwort.status || 503;
    throw fehler;
  }
  return { url, anon, token: antwort.body.access_token };
}

async function rest(fetchFn, sb, pfad, { method = 'GET', body, prefer } = {}) {
  const headers = {
    apikey: sb.anon,
    Authorization: 'Bearer ' + sb.token,
    Accept: 'application/json',
  };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (prefer) headers.Prefer = prefer;
  const res = await fetchFn(sb.url + '/rest/v1' + pfad, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const antwort = await jsonAntwort(res);
  if (!antwort.ok) {
    const msg = antwort.body && (antwort.body.message || antwort.body.error || antwort.body.hint);
    const fehler = new Error('HTTP ' + antwort.status + (msg ? ': ' + String(msg).slice(0, 180) : ''));
    fehler.status = antwort.status;
    fehler.body = antwort.body;
    throw fehler;
  }
  return antwort.body;
}

function rlsFehler(err) {
  const status = err && err.status;
  const text = String((err && err.message) || '');
  return status === 401 || status === 403
    || /42501|nur Gründer|Slot-Briefe|row-level security|permission denied/i.test(text);
}

async function kanalFinden(fetchFn, sb, item) {
  if (item.kanalSchluessel) {
    const q = new URLSearchParams({
      select: 'id,schluessel,marke,plattform_code,handle,aktiv',
      schluessel: 'eq.' + item.kanalSchluessel,
      limit: '1',
    });
    const zeilen = await rest(fetchFn, sb, '/posting_kanaele?' + q.toString());
    return Array.isArray(zeilen) && zeilen[0] ? zeilen[0] : null;
  }
  const q = new URLSearchParams({
    select: 'id,schluessel,marke,plattform_code,handle,aktiv',
    marke: 'eq.' + item.marke,
    plattform_code: 'eq.' + item.plattform_code,
    aktiv: 'eq.true',
    order: 'id.asc',
    limit: '5',
  });
  const zeilen = await rest(fetchFn, sb, '/posting_kanaele?' + q.toString());
  return Array.isArray(zeilen) && zeilen[0] ? zeilen[0] : null;
}

async function beitragFinden(fetchFn, sb, item) {
  if (item.postId) {
    const q = new URLSearchParams({
      select: 'id,status,freigabe,pipeline,medien,zusatz,kanal_id,marke',
      id: 'eq.' + item.postId,
      limit: '1',
    });
    const zeilen = await rest(fetchFn, sb, '/posting_beitraege?' + q.toString());
    return Array.isArray(zeilen) && zeilen[0] ? zeilen[0] : null;
  }
  if (item.externKey) {
    const q = new URLSearchParams({
      select: 'id,status,freigabe,pipeline,medien,zusatz,kanal_id,marke',
      'zusatz->>extern_key': 'eq.' + item.externKey,
      limit: '1',
    });
    try {
      const zeilen = await rest(fetchFn, sb, '/posting_beitraege?' + q.toString());
      if (Array.isArray(zeilen) && zeilen[0]) return zeilen[0];
    } catch (e) {
      if (e.status !== 400) throw e;
    }
  }
  return null;
}

function zusatzFuerDb(zusatz) {
  const z = {};
  const roh = zusatz && typeof zusatz === 'object' ? zusatz : {};
  for (const k of R.ZUSATZ_ERLAUBT) {
    if (k === 'trial_reel') {
      if (typeof roh[k] === 'boolean') z[k] = roh[k];
      continue;
    }
    if (k === 'trial_params') {
      if (roh[k] && typeof roh[k] === 'object' && !Array.isArray(roh[k])) z[k] = roh[k];
      continue;
    }
    if (typeof roh[k] === 'string' && roh[k]) z[k] = roh[k];
  }
  return z;
}

export async function lauf(opt) {
  const o = opt || {};
  const fsApi = o.fsApi || fs;
  const fetchFn = o.fetchFn || fetch;
  const log = typeof o.log === 'function' ? o.log : () => {};
  const env = o.env || process.env;
  const jetzt = typeof o.now === 'function' ? o.now : () => new Date();
  const args = o.args || {};
  if (!args.manifest) throw new Error('--manifest fehlt');
  const manifestPfad = path.resolve(args.manifest);
  if (!fsApi.existsSync(manifestPfad)) throw new Error('Manifest nicht gefunden');
  let roh;
  try { roh = JSON.parse(fsApi.readFileSync(manifestPfad, 'utf8')); }
  catch { throw new Error('Manifest ist kein gültiges JSON'); }
  const geprueft = R.manifestPruefen(roh);
  if (!geprueft.ok) {
    const fehler = new Error(geprueft.fehler.join(' '));
    fehler.fehler = geprueft.fehler;
    throw fehler;
  }
  const manifest = geprueft.manifest;
  const basisDir = path.dirname(manifestPfad);
  const statePfad = path.resolve(args.state || (manifestPfad + '.state.json'));
  const bucket = args.bucket || manifest.bucket || 'social-media';
  if (!R.BUCKETS.includes(bucket)) throw new Error('bucket ist social-media oder posting-medien');
  const apiUrl = args.apiUrl || env.CMS_API_URL || manifest.apiUrl || STANDARD_API;
  const token = tokenSauber(env.BOT_MEDIA_UPLOAD_TOKEN);
  if (!args.dryRun && token.length < 32) {
    throw new Error('BOT_MEDIA_UPLOAD_TOKEN fehlt oder ist kürzer als 32 Zeichen');
  }

  const stand = stateLaden(statePfad, fsApi);
  const bericht = {
    ok: true,
    dryRun: !!args.dryRun,
    onlyUpload: !!args.onlyUpload,
    bucket,
    apiUrl,
    stand: jetzt().toISOString(),
    dateien: [],
    beitraege: [],
    warnungen: [],
  };

  const vorhandeneMedien = [];
  let sb = null;
  if (!args.dryRun && !args.onlyUpload) {
    try {
      sb = await supabaseAnmelden({ fetchFn, env });
      const q = new URLSearchParams({ select: 'id,medien,zusatz,status,freigabe', limit: '2000' });
      const zeilen = await rest(fetchFn, sb, '/posting_beitraege?' + q.toString());
      for (const z of Array.isArray(zeilen) ? zeilen : []) {
        for (const m of Array.isArray(z.medien) ? z.medien : []) vorhandeneMedien.push(m);
      }
    } catch (e) {
      if (rlsFehler(e) || e.status === 503) {
        bericht.ok = false;
        bericht.warnungen.push(RLS_HINWEIS);
        logSicher(log, RLS_HINWEIS, token);
        throw Object.assign(new Error(RLS_HINWEIS + ' (' + e.message + ')'), { status: e.status || 403 });
      }
      throw e;
    }
  }

  for (const rohItem of manifest.beitraege) {
    let item = rohItem;
    const uploadMarke = markeFuerUpload(item.marke || manifest.marke);
    if (!uploadMarke) throw new Error('Marke ' + (item.marke || manifest.marke || '') + ' lässt sich nicht auf brand-a, brand-b oder brand-c abbilden');
    const medien = [];
    for (const datei of item.dateien) {
      const sicher = dateiImManifestOrdner(basisDir, datei.pfad, fsApi);
      const abs = sicher.realAbs;
      const stat = sicher.stat;
      const mime = datei.mimeType;
      const max = mimeMax(mime);
      if (!max) throw new Error('MIME-Typ nicht erlaubt: ' + mime);
      if (stat.size > max) throw new Error('Datei zu groß: ' + datei.pfad);
      const hash = sha256Datei(abs, fsApi);
      const route = stat.size <= MAX_DIREKT_BYTES ? 'direkt' : 'signiert';
      const eintrag = {
        key: item.key,
        pfad: datei.pfad,
        name: datei.name,
        mimeType: mime,
        sizeBytes: stat.size,
        sha256: hash,
        route,
        uebersprungen: false,
        medium: null,
      };
      const cacheKey = dateiCacheSchluessel(bucket, hash);
      const ausState = dateiAusState(stand, bucket, hash);
      if (ausState && ausState.medium) {
        eintrag.uebersprungen = true;
        eintrag.medium = ausState.medium;
        stand.dateien[cacheKey] = Object.assign({}, ausState, { bucket, sha256: hash });
        logSicher(log, 'Hash bekannt, Upload übersprungen: ' + datei.pfad, token);
      } else if (hashInMedien(vorhandeneMedien, hash)) {
        const gefunden = vorhandeneMedien.find((m) => m && m.sha256 === hash);
        eintrag.uebersprungen = true;
        eintrag.medium = gefunden;
        stand.dateien[cacheKey] = { medium: gefunden, sha256: hash, bucket };
        if (!args.dryRun) stateSpeichern(statePfad, stand, fsApi);
        logSicher(log, 'Hash schon in posting_beitraege.medien, Upload übersprungen: ' + datei.pfad, token);
      } else if (args.dryRun) {
        eintrag.medium = {
          art: MIME_ZU_ART[mime],
          name: datei.name,
          mimeType: mime,
          sha256: hash,
        };
        logSicher(log, 'Trockenlauf ' + route + ': ' + datei.pfad + ' (' + stat.size + ' Bytes)', token);
      } else {
        const bytes = fsApi.readFileSync(abs);
        const antwort = await dateiHochladen({
          fetchFn, apiUrl, token, bucket, marke: uploadMarke,
          dateiname: datei.name, mimeType: mime, bytes, log: (t) => logSicher(log, t, token),
        });
        const medium = Object.assign({}, antwort && antwort.medium ? antwort.medium : {}, { sha256: hash });
        eintrag.medium = medium;
        stand.dateien[cacheKey] = {
          medium,
          sha256: hash,
          bucket,
          pfad: antwort && (antwort.pfad || antwort.path),
          publicUrl: antwort && antwort.publicUrl,
        };
        stateSpeichern(statePfad, stand, fsApi);
        logSicher(log, 'Hochgeladen (' + route + '): ' + datei.pfad, token);
      }
      medien.push(mediumFuerDb(eintrag.medium, bucket, stand.dateien[cacheKey] && stand.dateien[cacheKey].pfad));
      bericht.dateien.push(eintrag);
    }

    const beitragBericht = {
      key: item.key,
      postId: item.postId || null,
      aktion: args.dryRun ? 'trocken' : (args.onlyUpload ? 'nur-upload' : 'offen'),
      medien,
    };

    if (!args.dryRun && !args.onlyUpload && sb) {
      try {
        if (!item.postId && stand.beitraege[item.key] && stand.beitraege[item.key].id) {
          item = Object.assign({}, item, { postId: stand.beitraege[item.key].id });
        }
        const vorhanden = await beitragFinden(fetchFn, sb, item);
        if (vorhanden) {
          beitragBericht.postId = vorhanden.id;
          if (vorhanden.status !== 'entwurf' || vorhanden.freigabe === 'freigegeben') {
            beitragBericht.aktion = 'uebersprungen';
            bericht.warnungen.push('Beitrag ' + vorhanden.id + ' ist nicht mehr Entwurf, Medien bleiben unverändert.');
            logSicher(log, 'Beitrag ' + vorhanden.id + ' ist ' + vorhanden.status + ', keine Änderung.', token);
          } else {
            const neu = medienZusammenfuehren(vorhanden.medien, medien);
            const patch = { medien: neu };
            const geaendert = await rest(fetchFn, sb, '/posting_beitraege?id=eq.' + vorhanden.id, {
              method: 'PATCH',
              body: patch,
              prefer: 'return=representation',
            });
            const zeile = Array.isArray(geaendert) ? geaendert[0] : geaendert;
            const soll = JSON.stringify(neu);
            const ist = JSON.stringify((zeile && zeile.medien) || []);
            if (!zeile || (medien.length && ist !== soll && JSON.stringify(vorhanden.medien || []) === ist)) {
              const hinweis = RLS_HINWEIS + ' PATCH hat medien nicht übernommen.';
              bericht.warnungen.push(hinweis);
              throw Object.assign(new Error(hinweis), { status: 403 });
            }
            beitragBericht.aktion = 'aktualisiert';
          }
        } else {
          const kanal = await kanalFinden(fetchFn, sb, item);
          if (!kanal) throw new Error('Kanal nicht gefunden für ' + item.key);
          const geplant = item.geplant_fuer || new Date(jetzt().getTime() + 2 * 24 * 3600 * 1000).toISOString();
          const insert = {
            kanal_id: kanal.id,
            geplant_fuer: geplant,
            titel: item.titel,
            text: item.text,
            medien,
            status: 'entwurf',
            freigabe: 'offen',
            pipeline: 'freigabe',
            format: item.format || '',
            sprache: item.sprache || '',
            zusatz: zusatzFuerDb(item.zusatz),
          };
          const angelegt = await rest(fetchFn, sb, '/posting_beitraege', {
            method: 'POST',
            body: insert,
            prefer: 'return=representation',
          });
          const zeile = Array.isArray(angelegt) ? angelegt[0] : angelegt;
          beitragBericht.postId = zeile && zeile.id;
          beitragBericht.aktion = 'angelegt';
          if (zeile && zeile.id && zeile.pipeline !== 'freigabe') {
            try {
              await rest(fetchFn, sb, '/posting_beitraege?id=eq.' + zeile.id, {
                method: 'PATCH',
                body: { pipeline: 'freigabe' },
                prefer: 'return=representation',
              });
            } catch (e) {
              bericht.warnungen.push('Beitrag ' + zeile.id + ' liegt als Entwurf, pipeline=freigabe konnte nicht gesetzt werden: ' + e.message);
            }
          }
        }
        stand.beitraege[item.key] = { id: beitragBericht.postId, medien };
        stateSpeichern(statePfad, stand, fsApi);
      } catch (e) {
        if (rlsFehler(e)) {
          bericht.ok = false;
          bericht.warnungen.push(RLS_HINWEIS);
          logSicher(log, RLS_HINWEIS, token);
          throw Object.assign(new Error(RLS_HINWEIS + ' (' + e.message + ')'), { status: e.status || 403 });
        }
        throw e;
      }
    }

    if (args.onlyUpload || args.dryRun) {
      stand.beitraege[item.key] = { id: item.postId || null, medien };
      if (!args.dryRun) stateSpeichern(statePfad, stand, fsApi);
    }
    bericht.beitraege.push(beitragBericht);
  }

  if (args.out) {
    atomarSchreiben(path.resolve(args.out), JSON.stringify(bericht, null, 2) + '\n', fsApi);
  }
  return bericht;
}

function hilfeText() {
  return [
    'node scripts/bot-upload-batch.mjs --manifest <pfad> [--dry-run] [--state <pfad>]',
    '  [--api-url <url>] [--bucket social-media|posting-medien] [--only-upload] [--out <pfad>]',
  ].join('\n');
}

const selbst = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (selbst) {
  (async () => {
    try {
      const args = parseArgs(process.argv.slice(2));
      if (args.hilfe || !args.manifest) {
        console.log(hilfeText());
        process.exit(args.hilfe ? 0 : 1);
      }
      const bericht = await lauf({ args, env: process.env, log: (t) => console.log(t) });
      if (!args.out) console.log(JSON.stringify({ ok: bericht.ok, dateien: bericht.dateien.length, beitraege: bericht.beitraege.length }));
      process.exit(bericht.ok ? 0 : 1);
    } catch (e) {
      console.error(sichereCliFehler(e && e.message ? e.message : e, process.env));
      process.exit(1);
    }
  })();
}
