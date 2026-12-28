/* Reine Prüfung für /api/bot-media-upload: Token, Bucket, MIME, Magic Bytes, Pfad, Vertrag.
   Keine Netzaufrufe, keine Zugangsdaten. Der Handler in api/bot-media-upload.mjs nutzt dieselben Regeln. */
import crypto from 'node:crypto';

export const BUCKETS = ['posting-medien', 'social-media'];
export const MARKEN = ['brand-a', 'brand-b', 'brand-c'];
export const BILD_MIME = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];
export const VIDEO_MIME = ['video/mp4', 'video/quicktime', 'video/webm'];
export const ERLAUBTE_MIME = BILD_MIME.concat(VIDEO_MIME);
export const ENDUNG_ZU_MIME = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.mp4': 'video/mp4',
  '.mov': 'video/quicktime',
  '.webm': 'video/webm',
};
export const MIME_ZU_ENDUNG = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
  'image/gif': '.gif',
  'video/mp4': '.mp4',
  'video/quicktime': '.mov',
  'video/webm': '.webm',
};

export const MAX_BILD_BYTES = 20 * 1024 * 1024;
export const MAX_VIDEO_BYTES = 150 * 1024 * 1024;
export const MAX_DIREKT_BYTES = 4 * 1024 * 1024;
export const MAX_JSON_BYTES = 6 * 1024 * 1024;
export const MAX_PFAD = 300;
export const MAX_DATEINAME = 120;
export const SIGNIERT_GUELTIG_S = 2 * 60 * 60;
export const MIN_TOKEN_LAENGE = 32;
export const STANDARD_URL = '';

const PFAD_TEIL = /^[A-Za-z0-9._-]+$/;
const MARKE_ALIAS = {
  'brand-a': 'brand-a',
  'brand-b': 'brand-b',
  'brand-c': 'brand-c',
};

export function text(v) {
  return String(v == null ? '' : v).trim();
}

export function kopfWert(headers, name) {
  if (!headers) return '';
  if (typeof headers.get === 'function') return headers.get(name) || '';
  const direkt = headers[name] || headers[name.toLowerCase()];
  return Array.isArray(direkt) ? direkt[0] : (direkt || '');
}

export function tokenAus(headers) {
  const kopf = String(kopfWert(headers, 'authorization') || '');
  if (kopf.toLowerCase().startsWith('bearer ')) return kopf.slice(7).trim();
  return String(kopfWert(headers, 'x-bot-upload-token') || '').trim();
}

export function gleich(a, b) {
  const ha = crypto.createHash('sha256').update(String(a || ''), 'utf8').digest();
  const hb = crypto.createHash('sha256').update(String(b || ''), 'utf8').digest();
  return crypto.timingSafeEqual(ha, hb);
}

export function supabaseKonfig(env) {
  const e = env || {};
  return {
    url: String(e.POSTING_URL || e.SUPABASE_URL || STANDARD_URL).replace(/\/$/, ''),
    anon: String(e.POSTING_ANON_KEY || e.SUPABASE_ANON_KEY || '').trim(),
    email: String(e.POSTING_EMAIL || '').trim(),
    passwort: String(e.POSTING_PASSWORT || ''),
  };
}

export function envStand(env) {
  const e = env || {};
  const fehlend = [];
  if (text(e.BOT_MEDIA_UPLOAD_TOKEN).length < MIN_TOKEN_LAENGE) fehlend.push('BOT_MEDIA_UPLOAD_TOKEN');
  const sb = supabaseKonfig(e);
  if (!sb.url) fehlend.push('POSTING_URL');
  if (!sb.anon) fehlend.push('POSTING_ANON_KEY');
  if (!sb.email) fehlend.push('POSTING_EMAIL');
  if (!sb.passwort) fehlend.push('POSTING_PASSWORT');
  return { bereit: fehlend.length === 0, fehlend };
}

export function zugangPruefen(req, env) {
  const stand = envStand(env);
  if (!stand.bereit) {
    return { ok: false, status: 503, fehler: 'nicht eingerichtet' };
  }
  const gegeben = tokenAus(req && (req.headers || req));
  if (!gegeben || !gleich(gegeben, text(env.BOT_MEDIA_UPLOAD_TOKEN))) {
    return { ok: false, status: 401, fehler: 'kein Zugang' };
  }
  return { ok: true };
}

export function inhaltstyp(headers) {
  return String(kopfWert(headers, 'content-type') || '').split(';')[0].trim().toLowerCase();
}

export function markeNorm(roh) {
  const k = text(roh).toLowerCase();
  return MARKE_ALIAS[k] || '';
}

export function artVon(mime) {
  const m = text(mime).toLowerCase();
  if (BILD_MIME.includes(m)) return 'bild';
  if (VIDEO_MIME.includes(m)) return 'video';
  return '';
}

export function maxBytesFuer(mime) {
  const art = artVon(mime);
  if (art === 'bild') return MAX_BILD_BYTES;
  if (art === 'video') return MAX_VIDEO_BYTES;
  return 0;
}

export function endungVon(name) {
  const n = text(name).toLowerCase();
  const i = n.lastIndexOf('.');
  return i >= 0 ? n.slice(i) : '';
}

export function dateinameSauber(name, mime) {
  const roh = text(name).split(/[/\\]/).pop() || '';
  const ohneCtrl = roh.replace(/[\u0000-\u001f\u007f]/g, '');
  const basis = ohneCtrl.replace(/[^A-Za-z0-9._-]+/g, '-').replace(/-+/g, '-').replace(/^[.-]+|[.-]+$/g, '');
  const endungSoll = MIME_ZU_ENDUNG[text(mime).toLowerCase()] || '';
  let stamm = basis;
  const endungIst = endungVon(basis);
  if (endungIst) stamm = basis.slice(0, -endungIst.length);
  stamm = stamm.replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^[.-]+|[.-]+$/g, '') || 'datei';
  const fertig = (stamm + endungSoll).slice(0, MAX_DATEINAME);
  return fertig;
}

export function mimeUndNamePruefen(mimeRoh, dateiname) {
  const mime = text(mimeRoh).toLowerCase();
  if (!mime) return { ok: false, fehler: 'MIME-Typ fehlt' };
  if (!ERLAUBTE_MIME.includes(mime)) {
    return { ok: false, fehler: 'MIME-Typ nicht erlaubt' };
  }
  const name = text(dateiname);
  if (!name) return { ok: false, fehler: 'Dateiname fehlt' };
  if (/[\u0000-\u001f\u007f]/.test(name) || name.includes('..') || /[\\/]/.test(name)) {
    return { ok: false, fehler: 'Ungültiger Dateiname' };
  }
  const endung = endungVon(name);
  if (!endung || !ENDUNG_ZU_MIME[endung]) {
    return { ok: false, fehler: 'Dateiendung nicht erlaubt' };
  }
  if (ENDUNG_ZU_MIME[endung] !== mime) {
    return { ok: false, fehler: 'Dateiendung passt nicht zum MIME-Typ' };
  }
  const lower = name.toLowerCase();
  if (/\.(svg|html?|js|mjs|css|xml|php|exe|sh)(\.|$)/i.test(lower)) {
    return { ok: false, fehler: 'Dateityp nicht erlaubt' };
  }
  return { ok: true, mime, art: artVon(mime), name: dateinameSauber(name, mime) };
}

export function bucketPruefen(roh) {
  const bucket = text(roh);
  if (!bucket) return { ok: false, fehler: 'Bucket fehlt' };
  if (!BUCKETS.includes(bucket)) return { ok: false, fehler: 'Bucket nicht erlaubt' };
  return { ok: true, bucket, oeffentlich: bucket === 'social-media' };
}

export function pfadPruefen(roh) {
  const pfad = text(roh);
  if (!pfad) return { ok: false, fehler: 'Pfad fehlt' };
  if (pfad.length > MAX_PFAD) return { ok: false, fehler: 'Pfad zu lang' };
  if (pfad.startsWith('/') || pfad.endsWith('/')) return { ok: false, fehler: 'Ungültiger Pfad' };
  if (pfad.includes('..') || pfad.includes('\\') || pfad.includes('//')) {
    return { ok: false, fehler: 'Ungültiger Pfad' };
  }
  if (/[\u0000-\u001f\u007f]/.test(pfad) || /%2e|%2f|%5c/i.test(pfad)) {
    return { ok: false, fehler: 'Ungültiger Pfad' };
  }
  if (pfad.includes('://') || pfad.includes('?') || pfad.includes('#') || pfad.includes(' ')) {
    return { ok: false, fehler: 'Ungültiger Pfad' };
  }
  const teile = pfad.split('/');
  if (teile.length < 3 || teile.length > 8) return { ok: false, fehler: 'Ungültiger Pfad' };
  if (teile[0] !== 'bot') return { ok: false, fehler: 'Pfad muss mit bot/ beginnen' };
  if (!MARKEN.includes(teile[1])) return { ok: false, fehler: 'Pfad braucht eine erlaubte Marke' };
  for (const teil of teile) {
    if (!teil || teil === '.' || teil === '..' || !PFAD_TEIL.test(teil)) {
      return { ok: false, fehler: 'Ungültiger Pfad' };
    }
  }
  const endung = endungVon(teile[teile.length - 1]);
  if (!ENDUNG_ZU_MIME[endung]) return { ok: false, fehler: 'Dateiendung nicht erlaubt' };
  return { ok: true, pfad, marke: teile[1], mimeAusEndung: ENDUNG_ZU_MIME[endung] };
}

export function pfadBauen({ marke, dateiname, mime, id, tag }) {
  const m = markeNorm(marke);
  if (!m) return { ok: false, fehler: 'Marke fehlt oder ist unbekannt' };
  const name = dateinameSauber(dateiname, mime);
  const kennung = text(id) || crypto.randomUUID();
  if (!/^[A-Za-z0-9-]{8,80}$/.test(kennung)) return { ok: false, fehler: 'Ungültige Kennung' };
  const datum = text(tag) || new Date().toISOString().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(datum)) return { ok: false, fehler: 'Ungültiges Datum' };
  const pfad = 'bot/' + m + '/' + datum + '/' + kennung + '-' + name;
  return pfadPruefen(pfad);
}

function beginntMit(buf, bytes, offset) {
  const o = offset || 0;
  if (!buf || buf.length < o + bytes.length) return false;
  for (let i = 0; i < bytes.length; i++) if (buf[o + i] !== bytes[i]) return false;
  return true;
}

function ascii(buf, start, len) {
  if (!buf || buf.length < start + len) return '';
  return Buffer.from(buf.subarray(start, start + len)).toString('ascii');
}

export function magicMime(bytes) {
  const buf = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes || []);
  if (buf.length < 12) return '';
  if (beginntMit(buf, [0xff, 0xd8, 0xff])) return 'image/jpeg';
  if (beginntMit(buf, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'image/png';
  if (ascii(buf, 0, 4) === 'RIFF' && ascii(buf, 8, 4) === 'WEBP') return 'image/webp';
  if (ascii(buf, 0, 6) === 'GIF87a' || ascii(buf, 0, 6) === 'GIF89a') return 'image/gif';
  if (beginntMit(buf, [0x1a, 0x45, 0xdf, 0xa3])) return 'video/webm';
  if (ascii(buf, 4, 4) === 'ftyp') {
    const brand = ascii(buf, 8, 4).toLowerCase();
    if (brand === 'qt  ' || brand.startsWith('qt')) return 'video/quicktime';
    return 'video/mp4';
  }
  return '';
}

export function magicPasst(bytes, mime) {
  const erkannt = magicMime(bytes);
  const soll = text(mime).toLowerCase();
  if (!erkannt) return false;
  if (erkannt === soll) return true;
  if (soll === 'video/mp4' && erkannt === 'video/quicktime') return true;
  if (soll === 'video/quicktime' && erkannt === 'video/mp4') return true;
  return false;
}

export function siehtAusWieText(bytes) {
  const buf = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes || []);
  const kopf = buf.subarray(0, 64).toString('utf8').trim().toLowerCase();
  return kopf.startsWith('<svg') || kopf.startsWith('<?xml') || kopf.startsWith('<!doctype')
    || kopf.startsWith('<html') || kopf.startsWith('<script') || kopf.startsWith('{')
    || kopf.startsWith('#!/');
}

export function groessePruefen(mime, sizeBytes, modus) {
  const n = Number(sizeBytes);
  if (!Number.isFinite(n) || n <= 0 || Math.floor(n) !== n) {
    return { ok: false, fehler: 'sizeBytes fehlt oder ist ungültig' };
  }
  const max = maxBytesFuer(mime);
  if (!max) return { ok: false, fehler: 'MIME-Typ nicht erlaubt' };
  if (n > max) return { ok: false, fehler: 'Datei zu groß' };
  if (modus === 'direkt' && n > MAX_DIREKT_BYTES) {
    return { ok: false, fehler: 'Direkt-Upload höchstens 4 MB, sonst modus signiert' };
  }
  return { ok: true, sizeBytes: n };
}

export function base64Lesen(roh) {
  const s = text(roh).replace(/\s+/g, '');
  if (!s) return { ok: false, fehler: 'inhaltBase64 fehlt' };
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(s) || s.length % 4 !== 0) {
    return { ok: false, fehler: 'inhaltBase64 ungültig' };
  }
  let buf;
  try { buf = Buffer.from(s, 'base64'); } catch (e) {
    return { ok: false, fehler: 'inhaltBase64 ungültig' };
  }
  if (!buf.length) return { ok: false, fehler: 'Leere Datei' };
  return { ok: true, bytes: buf };
}

export function publicUrlFuer(basis, bucket, pfad) {
  if (bucket !== 'social-media') return null;
  const teile = String(pfad).split('/').map(encodeURIComponent).join('/');
  return String(basis || STANDARD_URL).replace(/\/$/, '') + '/storage/v1/object/public/social-media/' + teile;
}

export function mediumFuer({ bucket, pfad, name, art, mimeType, publicUrl }) {
  if (bucket === 'social-media') {
    return { art, url: publicUrl, name, mimeType };
  }
  return { art, pfad, name, mimeType };
}

export function antwortKoerper({
  modus, bucket, pfad, name, mimeType, art, sizeBytes, basis, signedUploadUrl, token,
}) {
  const publicUrl = publicUrlFuer(basis, bucket, pfad);
  const body = {
    ok: true,
    modus,
    bucket,
    path: pfad,
    pfad,
    name,
    mimeType,
    art,
    sizeBytes: sizeBytes == null ? null : sizeBytes,
    publicUrl,
    medium: mediumFuer({ bucket, pfad, name, art, mimeType, publicUrl }),
  };
  if (modus === 'signiert') {
    body.signedUploadUrl = signedUploadUrl;
    body.token = token;
    body.expiresIn = SIGNIERT_GUELTIG_S;
    body.hinweis = 'Datei per PUT an signedUploadUrl senden, Content-Type = mimeType. Danach modus bestaetigen.';
  }
  if (bucket === 'posting-medien') {
    body.hinweis = (body.hinweis ? body.hinweis + ' ' : '')
      + 'posting-medien ist privat: in posting_beitraege.medien pfad speichern, das CMS signiert die Adresse.';
  }
  if (bucket === 'social-media') {
    body.hinweis = (body.hinweis ? body.hinweis + ' ' : '')
      + 'social-media ist öffentlich: publicUrl bzw. medium.url in posting_beitraege.medien verwenden.';
  }
  return body;
}

export function jsonLesen(roh) {
  if (roh && typeof roh === 'object' && !Buffer.isBuffer(roh) && !Array.isArray(roh)) {
    return { ok: true, daten: roh };
  }
  const s = typeof roh === 'string' ? roh : (Buffer.isBuffer(roh) ? roh.toString('utf8') : '');
  if (!s) return { ok: false, fehler: 'JSON fehlt' };
  try {
    const daten = JSON.parse(s);
    if (!daten || typeof daten !== 'object' || Array.isArray(daten)) {
      return { ok: false, fehler: 'JSON muss ein Objekt sein' };
    }
    return { ok: true, daten };
  } catch (e) {
    return { ok: false, fehler: 'JSON ungültig' };
  }
}

export function anfragePruefen(daten) {
  const d = daten || {};
  const modusRoh = text(d.modus || d.mode).toLowerCase();
  const modus = modusRoh || (d.inhaltBase64 || d.base64 ? 'direkt' : (d.sizeBytes != null ? 'signiert' : 'direkt'));
  if (!['direkt', 'signiert', 'bestaetigen'].includes(modus)) {
    return { ok: false, fehler: 'modus ist direkt, signiert oder bestaetigen' };
  }
  const bucket = bucketPruefen(d.bucket);
  if (!bucket.ok) return bucket;

  if (modus === 'bestaetigen') {
    const pfad = pfadPruefen(d.pfad || d.path);
    if (!pfad.ok) return pfad;
    const mime = mimeUndNamePruefen(d.mimeType || d.mime || pfad.mimeAusEndung, d.dateiname || d.name || pfad.pfad.split('/').pop());
    if (!mime.ok) return mime;
    if (mime.mime !== pfad.mimeAusEndung) return { ok: false, fehler: 'Dateiendung passt nicht zum MIME-Typ' };
    return {
      ok: true, modus, bucket: bucket.bucket, pfad: pfad.pfad, marke: pfad.marke,
      mime: mime.mime, art: mime.art, name: mime.name,
    };
  }

  const marke = markeNorm(d.marke);
  if (!marke) return { ok: false, fehler: 'Marke fehlt oder ist unbekannt' };
  const mime = mimeUndNamePruefen(d.mimeType || d.mime || d.contentType, d.dateiname || d.name || d.filename);
  if (!mime.ok) return mime;

  let pfad;
  if (d.pfad || d.path) {
    const geprueft = pfadPruefen(d.pfad || d.path);
    if (!geprueft.ok) return geprueft;
    if (geprueft.marke !== marke) return { ok: false, fehler: 'Pfad-Marke passt nicht zur Marke' };
    if (geprueft.mimeAusEndung !== mime.mime) return { ok: false, fehler: 'Dateiendung passt nicht zum MIME-Typ' };
    pfad = geprueft;
  } else {
    pfad = pfadBauen({ marke, dateiname: mime.name, mime: mime.mime });
    if (!pfad.ok) return pfad;
  }

  if (modus === 'signiert') {
    const groesse = groessePruefen(mime.mime, d.sizeBytes, 'signiert');
    if (!groesse.ok) return groesse;
    return {
      ok: true, modus, bucket: bucket.bucket, pfad: pfad.pfad, marke,
      mime: mime.mime, art: mime.art, name: mime.name, sizeBytes: groesse.sizeBytes,
    };
  }

  const b64 = base64Lesen(d.inhaltBase64 || d.base64);
  if (!b64.ok) return b64;
  return direktBytesPruefen({
    bucket: bucket.bucket, pfad: pfad.pfad, marke, mime: mime.mime, art: mime.art, name: mime.name, bytes: b64.bytes,
  });
}

export function direktBytesPruefen({ bucket, pfad, marke, mime, art, name, bytes }) {
  const groesse = groessePruefen(mime, bytes.length, 'direkt');
  if (!groesse.ok) return groesse;
  if (siehtAusWieText(bytes)) return { ok: false, fehler: 'Dateiinhalt ist kein erlaubtes Medium' };
  if (!magicPasst(bytes, mime)) return { ok: false, fehler: 'Magic Bytes passen nicht zum MIME-Typ' };
  return {
    ok: true, modus: 'direkt', bucket, pfad, marke, mime, art, name,
    sizeBytes: groesse.sizeBytes, bytes,
  };
}

export function sichereFehler(status, fehler) {
  const erlaubt = {
    400: true, 401: true, 405: true, 409: true, 413: true, 415: true, 500: true, 502: true, 503: true,
  };
  const code = erlaubt[status] ? status : 500;
  const msg = String(fehler || 'Fehler').replace(/bearer\s+\S+/gi, 'Bearer [entfernt]').slice(0, 180);
  return { status: code, body: { fehler: msg } };
}
