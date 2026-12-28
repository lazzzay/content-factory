/* Liest die Zugangsdatei des Publishers. Die Datei bleibt außerhalb des Repos.
   Ohne Datei sind alle Adapter aus. Schlüsselwerte kommen nie in Fehlermeldungen.
   Rotierende OAuth-Tokens (X) schreibt persistiereKanalZugang sofort zurück. */
import fs from 'node:fs';
import path from 'node:path';

const GEHEIM = new Set(['token', 'passwort', 'api_secret', 'token_secret', 'api_key', 'buffer_token', 'refresh_token', 'client_secret']);
const FELDER = new Set([...GEHEIM, 'server', 'identifier', 'autor', 'board_id', 'publication_id', 'blog', 'user_agent', 'ig_user_id', 'oeffentlich', 'audience_id', 'from', 'buffer_profile_id', 'client_id', 'expires_at']);
const KANAL_SCHLUESSEL = /^(brand-a|brand-b|brand-c)\|[a-z]+\|[a-z0-9._-]+$/;
const OVERLAY_BLOB = 'posting-oauth/zugang-overlay.json';
const OVERLAY_FELDER = ['token', 'refresh_token', 'expires_at', 'client_id', 'client_secret'];

function istServiceRole(wert) {
  const teile = String(wert).split('.');
  if (teile.length !== 3) return false;
  try {
    const json = JSON.parse(Buffer.from(teile[1], 'base64url').toString('utf8'));
    return json && json.role === 'service_role';
  } catch {
    return false;
  }
}

export function dateiIstPrivat(mode) {
  return (mode & 0o077) === 0;
}

export function parseZugangJson(roh) {
  let json;
  try {
    json = typeof roh === 'string' ? JSON.parse(roh) : roh;
  } catch {
    return { kanaele: {}, geheimnisse: [], fehler: 'Zugangsdaten sind kein gültiges JSON. Nichts wird gesendet.' };
  }
  const kanaele = {};
  const geheimnisse = [];
  const quelle = json && json.kanaele && typeof json.kanaele === 'object' ? json.kanaele : null;
  if (!quelle) return { kanaele: {}, geheimnisse: [], fehler: 'Zugangsdaten enthalten keine Kanäle. Nichts wird gesendet.' };
  for (const [schluessel, wert] of Object.entries(quelle)) {
    if (!/^(brand-a|brand-b|brand-c)\|[a-z]+\|[a-z0-9._-]+$/.test(schluessel)) continue;
    if (!wert || typeof wert !== 'object') continue;
    const eintrag = {};
    for (const [feld, inhalt] of Object.entries(wert)) {
      if (!FELDER.has(feld)) continue;
      if (typeof inhalt === 'string' && istServiceRole(inhalt)) {
        return { kanaele: {}, geheimnisse: [], fehler: 'Zugangsdaten enthalten einen service_role-Schlüssel. Nichts wird gesendet.' };
      }
      if (feld === 'oeffentlich') eintrag.oeffentlich = inhalt === true || inhalt === 'ja';
      else if (feld === 'expires_at' && typeof inhalt === 'number' && Number.isFinite(inhalt)) eintrag.expires_at = String(Math.trunc(inhalt));
      else if (typeof inhalt === 'string' && inhalt.trim()) eintrag[feld] = inhalt.trim();
      if (GEHEIM.has(feld) && typeof inhalt === 'string' && inhalt.length >= 6) geheimnisse.push(inhalt);
    }
    kanaele[schluessel] = eintrag;
  }
  return { kanaele, geheimnisse, fehler: '' };
}

export function mitUmgebungsSchluesseln(zugang, env = process.env) {
  const kanaele = { ...(zugang && zugang.kanaele) };
  const geheimnisse = [...((zugang && zugang.geheimnisse) || [])];
  const resendKey = String(env.RESEND_API_KEY || '').trim();
  const bufferToken = String(env.BUFFER_TOKEN || '').trim();
  if (resendKey.length >= 6) geheimnisse.push(resendKey);
  if (bufferToken.length >= 6) geheimnisse.push(bufferToken);
  for (const [schluessel, wert] of Object.entries(kanaele)) {
    const eintrag = { ...wert };
    if (schluessel.includes('|resend|') && resendKey && !eintrag.api_key && !eintrag.token) eintrag.api_key = resendKey;
    if (schluessel.includes('|tiktok|') && bufferToken && !eintrag.buffer_token) eintrag.buffer_token = bufferToken;
    kanaele[schluessel] = eintrag;
  }
  if (resendKey) {
    for (const schluessel of ['brand-c|resend|brand-c-newsletter', 'brand-b|resend|brand-b-newsletter']) {
      if (!kanaele[schluessel]) kanaele[schluessel] = { api_key: resendKey };
      else if (!kanaele[schluessel].api_key && !kanaele[schluessel].token) kanaele[schluessel] = { ...kanaele[schluessel], api_key: resendKey };
    }
  }
  return { kanaele, geheimnisse, fehler: (zugang && zugang.fehler) || '' };
}

export function leseZugang(env = process.env, io = fs) {
  if (env.POSTING_ZUGANG_JSON) return mitUmgebungsSchluesseln(parseZugangJson(env.POSTING_ZUGANG_JSON), env);
  const pfad = env.POSTING_ZUGANG_DATEI || '';
  if (!pfad) return mitUmgebungsSchluesseln({ kanaele: {}, geheimnisse: [], fehler: '' }, env);
  let stat;
  try {
    stat = io.statSync(pfad);
  } catch {
    return { kanaele: {}, geheimnisse: [], fehler: 'Zugangsdatei nicht lesbar. Nichts wird gesendet.' };
  }
  if (!dateiIstPrivat(stat.mode)) {
    return { kanaele: {}, geheimnisse: [], fehler: 'Zugangsdatei ist für andere lesbar. Nichts wird gesendet.' };
  }
  let roh;
  try {
    roh = io.readFileSync(pfad, 'utf8');
  } catch {
    return { kanaele: {}, geheimnisse: [], fehler: 'Zugangsdatei nicht lesbar. Nichts wird gesendet.' };
  }
  const gelesen = parseZugangJson(roh);
  if (gelesen.fehler === 'Zugangsdaten sind kein gültiges JSON. Nichts wird gesendet.') {
    return { kanaele: {}, geheimnisse: [], fehler: 'Zugangsdatei ist kein gültiges JSON. Nichts wird gesendet.' };
  }
  if (gelesen.fehler === 'Zugangsdaten enthalten keine Kanäle. Nichts wird gesendet.') {
    return { kanaele: {}, geheimnisse: [], fehler: 'Zugangsdatei enthält keine Kanäle. Nichts wird gesendet.' };
  }
  if (gelesen.fehler === 'Zugangsdaten enthalten einen service_role-Schlüssel. Nichts wird gesendet.') {
    return { kanaele: {}, geheimnisse: [], fehler: 'Zugangsdatei enthält einen service_role-Schlüssel. Nichts wird gesendet.' };
  }
  return mitUmgebungsSchluesseln(gelesen, env);
}

function kanalSchluesselOk(schluessel) {
  return KANAL_SCHLUESSEL.test(String(schluessel || ''));
}

function overlayPfad(env, dateiIo = fs) {
  const eigen = String((env && env.POSTING_ZUGANG_OVERLAY) || '').trim();
  if (eigen) return eigen;
  const datei = String((env && env.POSTING_ZUGANG_DATEI) || '').trim();
  if (!datei) return '';
  return path.join(path.dirname(datei), 'posting-oauth-overlay.json');
}

function overlayFelder(roh) {
  const eintrag = {};
  if (!roh || typeof roh !== 'object') return eintrag;
  for (const feld of OVERLAY_FELDER) {
    const wert = roh[feld];
    if (feld === 'expires_at' && typeof wert === 'number' && Number.isFinite(wert)) {
      eintrag.expires_at = String(Math.trunc(wert));
    } else if (typeof wert === 'string' && wert.trim()) {
      eintrag[feld] = wert.trim();
    }
  }
  return eintrag;
}

function parseOverlay(roh) {
  let json;
  try {
    json = typeof roh === 'string' ? JSON.parse(roh) : roh;
  } catch {
    return {};
  }
  const quelle = json && json.kanaele && typeof json.kanaele === 'object' ? json.kanaele : json;
  if (!quelle || typeof quelle !== 'object') return {};
  const kanaele = {};
  for (const [schluessel, wert] of Object.entries(quelle)) {
    if (!kanalSchluesselOk(schluessel)) continue;
    const felder = overlayFelder(wert);
    if (Object.keys(felder).length) kanaele[schluessel] = felder;
  }
  return kanaele;
}

function geheimnisseAus(kanaele, vorhanden) {
  const liste = [...(vorhanden || [])];
  for (const eintrag of Object.values(kanaele || {})) {
    if (!eintrag || typeof eintrag !== 'object') continue;
    for (const feld of GEHEIM) {
      const wert = eintrag[feld];
      if (typeof wert === 'string' && wert.length >= 6 && !liste.includes(wert)) liste.push(wert);
    }
  }
  return liste;
}

export function mischeOverlay(zugang, overlayKanaele) {
  const kanaele = { ...((zugang && zugang.kanaele) || {}) };
  for (const [schluessel, felder] of Object.entries(overlayKanaele || {})) {
    if (!kanalSchluesselOk(schluessel) || !felder) continue;
    kanaele[schluessel] = { ...(kanaele[schluessel] || {}), ...overlayFelder(felder) };
  }
  return {
    kanaele,
    geheimnisse: geheimnisseAus(kanaele, zugang && zugang.geheimnisse),
    fehler: (zugang && zugang.fehler) || '',
  };
}

function schreibePrivat(pfad, inhalt, dateiIo = fs) {
  const tmp = pfad + '.tmp-' + process.pid;
  dateiIo.writeFileSync(tmp, inhalt, { encoding: 'utf8', mode: 0o600 });
  dateiIo.renameSync(tmp, pfad);
  try { dateiIo.chmodSync(pfad, 0o600); } catch { /* Rechte setzt writeFileSync, falls das System chmod nicht braucht */ }
}

function liesOverlayDatei(env, dateiIo = fs) {
  const pfad = overlayPfad(env, dateiIo);
  if (!pfad) return {};
  try {
    const stat = dateiIo.statSync(pfad);
    if (!dateiIstPrivat(stat.mode)) return {};
    return parseOverlay(dateiIo.readFileSync(pfad, 'utf8'));
  } catch {
    return {};
  }
}

function schreibeOverlayDatei(env, kanaele, dateiIo = fs) {
  const pfad = overlayPfad(env, dateiIo);
  if (!pfad) return { ok: false, grund: 'kein Overlay-Pfad' };
  const ordner = path.dirname(pfad);
  try { dateiIo.mkdirSync(ordner, { recursive: true, mode: 0o700 }); } catch { /* Ordner existiert */ }
  schreibePrivat(pfad, JSON.stringify({ kanaele }, null, 2) + '\n', dateiIo);
  return { ok: true, ziel: 'overlay-datei' };
}

function aktualisiereZugangsdatei(env, schluessel, felder, dateiIo = fs) {
  const pfad = String((env && env.POSTING_ZUGANG_DATEI) || '').trim();
  if (!pfad || (env && env.POSTING_ZUGANG_JSON)) return { ok: false, grund: 'keine schreibbare Zugangsdatei' };
  let stat;
  try {
    stat = dateiIo.statSync(pfad);
  } catch {
    return { ok: false, grund: 'Zugangsdatei nicht lesbar' };
  }
  if (!dateiIstPrivat(stat.mode)) return { ok: false, grund: 'Zugangsdatei ist für andere lesbar' };
  let json;
  try {
    json = JSON.parse(dateiIo.readFileSync(pfad, 'utf8'));
  } catch {
    return { ok: false, grund: 'Zugangsdatei ist kein gültiges JSON' };
  }
  if (!json || typeof json !== 'object') json = {};
  if (!json.kanaele || typeof json.kanaele !== 'object') json.kanaele = {};
  const alt = json.kanaele[schluessel] && typeof json.kanaele[schluessel] === 'object' ? json.kanaele[schluessel] : {};
  json.kanaele[schluessel] = { ...alt, ...overlayFelder(felder) };
  schreibePrivat(pfad, JSON.stringify(json, null, 2) + '\n', dateiIo);
  return { ok: true, ziel: 'datei' };
}

async function blobLesen(env, blobGet) {
  const token = String((env && env.BLOB_READ_WRITE_TOKEN) || '').trim();
  if (!token && typeof blobGet !== 'function') return {};
  try {
    const getFn = blobGet || (await import('@vercel/blob')).get;
    const gelesen = await getFn(OVERLAY_BLOB, { token, access: 'private' });
    if (!gelesen) return {};
    let roh = '';
    if (typeof gelesen === 'string') roh = gelesen;
    else if (gelesen.text && typeof gelesen.text === 'function') roh = await gelesen.text();
    else if (gelesen.body) {
      const chunks = [];
      for await (const teil of gelesen.body) chunks.push(teil);
      roh = Buffer.concat(chunks.map((c) => Buffer.from(c))).toString('utf8');
    } else if (typeof gelesen.arrayBuffer === 'function') {
      roh = Buffer.from(await gelesen.arrayBuffer()).toString('utf8');
    }
    return parseOverlay(roh);
  } catch {
    return {};
  }
}

async function blobSchreiben(env, kanaele, blobPut) {
  const token = String((env && env.BLOB_READ_WRITE_TOKEN) || '').trim();
  if (!token && typeof blobPut !== 'function') return { ok: false, grund: 'kein Blob-Speicher' };
  try {
    const putFn = blobPut || (await import('@vercel/blob')).put;
    await putFn(OVERLAY_BLOB, JSON.stringify({ kanaele }), {
      access: 'private',
      token,
      addRandomSuffix: false,
      allowOverwrite: true,
      contentType: 'application/json',
    });
    return { ok: true, ziel: 'blob' };
  } catch {
    return { ok: false, grund: 'Blob-Speicher nicht schreibbar' };
  }
}

export async function ladeZugangMitOverlay(env = process.env, dateiIo = fs, blobGet) {
  const basis = leseZugang(env, dateiIo);
  const dateiOverlay = liesOverlayDatei(env, dateiIo);
  const blobOverlay = await blobLesen(env, blobGet);
  return mischeOverlay(mischeOverlay(basis, dateiOverlay), blobOverlay);
}

export async function persistiereKanalZugang({
  env = process.env,
  schluessel,
  felder,
  dateiIo = fs,
  blobGet,
  blobPut,
} = {}) {
  if (!kanalSchluesselOk(schluessel)) return { ok: false, grund: 'unbekannter Kanal' };
  const sauber = overlayFelder(felder);
  if (!sauber.refresh_token && !sauber.token) return { ok: false, grund: 'keine Tokens zum Speichern' };

  const datei = aktualisiereZugangsdatei(env, schluessel, sauber, dateiIo);
  if (datei.ok) return datei;

  const bisher = {
    ...liesOverlayDatei(env, dateiIo),
    ...(await blobLesen(env, blobGet)),
  };
  bisher[schluessel] = { ...(bisher[schluessel] || {}), ...sauber };

  const blob = await blobSchreiben(env, bisher, blobPut);
  if (blob.ok) {
    try { schreibeOverlayDatei(env, bisher, dateiIo); } catch { /* Blob ist die dauerhafte Kopie */ }
    return blob;
  }

  const overlay = overlayPfad(env, dateiIo);
  if (overlay) {
    try {
      return schreibeOverlayDatei(env, bisher, dateiIo);
    } catch {
      return { ok: false, grund: 'Overlay-Datei nicht schreibbar' };
    }
  }
  return { ok: false, grund: blob.grund || 'kein Speicher für rotierende Tokens' };
}

export { OVERLAY_BLOB, KANAL_SCHLUESSEL };
