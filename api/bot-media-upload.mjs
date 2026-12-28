/* Token-geschützter Upload für die Content-Bots. Kein service_role.
   Die Bots kennen nur BOT_MEDIA_UPLOAD_TOKEN. Der Server meldet sich mit dem
   technischen Konto an und schreibt nur unter bot/<marke>/ in posting-medien
   oder social-media. Große Videos gehen per signierter Upload-URL direkt zu Storage. */
import {
  envStand, zugangPruefen, inhaltstyp, kopfWert, jsonLesen, anfragePruefen,
  direktBytesPruefen, mimeUndNamePruefen, markeNorm, pfadBauen, pfadPruefen,
  bucketPruefen, antwortKoerper, supabaseKonfig, sichereFehler, magicPasst, siehtAusWieText,
  groessePruefen, MAX_DIREKT_BYTES, MAX_JSON_BYTES, ERLAUBTE_MIME,
} from '../bot-media-upload-logik.mjs';

async function rohLesen(req, maxBytes) {
  if (!req) return Buffer.alloc(0);
  if (Buffer.isBuffer(req.body)) {
    if (req.body.length > maxBytes) return { zuGross: true, bytes: req.body };
    return req.body;
  }
  if (req.body instanceof Uint8Array) {
    const buf = Buffer.from(req.body);
    if (buf.length > maxBytes) return { zuGross: true, bytes: buf };
    return buf;
  }
  if (typeof req.body === 'string') {
    const buf = Buffer.from(req.body);
    if (buf.length > maxBytes) return { zuGross: true, bytes: buf };
    return buf;
  }
  if (req.body == null && typeof req[Symbol.asyncIterator] === 'function') {
    const teile = [];
    let n = 0;
    for await (const chunk of req) {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      n += buf.length;
      if (n > maxBytes) return { zuGross: true };
      teile.push(buf);
    }
    return Buffer.concat(teile, n);
  }
  if (typeof req.arrayBuffer === 'function' && req.body == null) {
    const ab = await req.arrayBuffer();
    const buf = Buffer.from(ab);
    if (buf.length > maxBytes) return { zuGross: true, bytes: buf };
    return buf;
  }
  return Buffer.alloc(0);
}

async function jsonBody(req) {
  if (req && req.body && typeof req.body === 'object' && !Buffer.isBuffer(req.body) && !(req.body instanceof Uint8Array)) {
    return jsonLesen(req.body);
  }
  const roh = await rohLesen(req, MAX_JSON_BYTES);
  if (roh && roh.zuGross) return { ok: false, status: 413, fehler: 'Anfrage zu groß' };
  const buf = Buffer.isBuffer(roh) ? roh : Buffer.alloc(0);
  if (buf.length > MAX_JSON_BYTES) return { ok: false, status: 413, fehler: 'Anfrage zu groß' };
  return jsonLesen(buf.toString('utf8'));
}

async function anmelden({ env, fetchFn }) {
  const sb = supabaseKonfig(env);
  const res = await fetchFn(sb.url + '/auth/v1/token?grant_type=password', {
    method: 'POST',
    headers: { apikey: sb.anon, 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ email: sb.email, password: sb.passwort }),
  });
  if (!res.ok) return { ok: false, status: 503, fehler: 'Speicher-Anmeldung fehlgeschlagen' };
  const json = await res.json().catch(() => ({}));
  if (!json || typeof json.access_token !== 'string' || !json.access_token) {
    return { ok: false, status: 503, fehler: 'Speicher-Anmeldung ohne Token' };
  }
  return { ok: true, token: json.access_token, sb };
}

function objektPfad(bucket, pfad) {
  return '/storage/v1/object/' + bucket + '/' + pfad.split('/').map(encodeURIComponent).join('/');
}

async function direktHochladen({ fetchFn, sb, token, bucket, pfad, mime, bytes }) {
  const res = await fetchFn(sb.url + objektPfad(bucket, pfad), {
    method: 'POST',
    headers: {
      apikey: sb.anon,
      Authorization: 'Bearer ' + token,
      'Content-Type': mime,
      'x-upsert': 'false',
    },
    body: bytes,
  });
  if (res.status === 409 || res.status === 400) {
    const t = await res.text().catch(() => '');
    if (/already exists|Duplicate|409/i.test(t) || res.status === 409) {
      return { ok: false, status: 409, fehler: 'Pfad ist schon belegt' };
    }
  }
  if (!res.ok) return { ok: false, status: 502, fehler: 'Upload fehlgeschlagen' };
  return { ok: true };
}

async function signierteUrl({ fetchFn, sb, token, bucket, pfad }) {
  const res = await fetchFn(sb.url + '/storage/v1/object/upload/sign/' + bucket + '/' + pfad.split('/').map(encodeURIComponent).join('/'), {
    method: 'POST',
    headers: {
      apikey: sb.anon,
      Authorization: 'Bearer ' + token,
      Accept: 'application/json',
    },
  });
  if (!res.ok) return { ok: false, status: 502, fehler: 'Signierte Upload-URL fehlgeschlagen' };
  const json = await res.json().catch(() => ({}));
  const rel = String((json && (json.url || json.signedUrl || json.signedURL)) || '');
  const tok = String((json && json.token) || '');
  if (!tok && !rel) return { ok: false, status: 502, fehler: 'Signierte Upload-URL unvollständig' };
  let signedUploadUrl = rel;
  if (rel.startsWith('/')) signedUploadUrl = sb.url + '/storage/v1' + rel;
  else if (rel && !/^https:\/\//.test(rel)) signedUploadUrl = sb.url + '/storage/v1/' + rel.replace(/^\//, '');
  if (!signedUploadUrl && tok) {
    signedUploadUrl = sb.url + '/storage/v1/object/upload/sign/' + bucket + '/'
      + pfad.split('/').map(encodeURIComponent).join('/') + '?token=' + encodeURIComponent(tok);
  }
  return { ok: true, signedUploadUrl, token: tok };
}

async function objektLoeschen({ fetchFn, sb, token, bucket, pfad }) {
  try {
    await fetchFn(sb.url + objektPfad(bucket, pfad), {
      method: 'DELETE',
      headers: {
        apikey: sb.anon,
        Authorization: 'Bearer ' + token,
      },
    });
  } catch (e) { /* Aufräumen darf die Ablehnung nicht überschreiben */ }
}

async function objektKopf({ fetchFn, sb, token, bucket, pfad }) {
  const url = bucket === 'social-media'
    ? sb.url + '/storage/v1/object/public/' + bucket + '/' + pfad.split('/').map(encodeURIComponent).join('/')
    : sb.url + '/storage/v1/object/authenticated/' + bucket + '/' + pfad.split('/').map(encodeURIComponent).join('/');
  const headers = bucket === 'social-media'
    ? {}
    : { apikey: sb.anon, Authorization: 'Bearer ' + token };
  const res = await fetchFn(url, { method: 'GET', headers: { ...headers, Range: 'bytes=0-63' } });
  if (res.status === 404 || res.status === 400) return { ok: false, status: 404, fehler: 'Datei noch nicht im Speicher' };
  if (!res.ok && res.status !== 206) return { ok: false, status: 502, fehler: 'Datei konnte nicht geprüft werden' };
  const ab = await res.arrayBuffer();
  const bytes = Buffer.from(ab);
  const sizeKopf = res.headers && typeof res.headers.get === 'function'
    ? (res.headers.get('content-range') || res.headers.get('content-length') || '')
    : '';
  let sizeBytes = 0;
  const m = /\/(\d+)\s*$/.exec(sizeKopf);
  if (m) sizeBytes = Number(m[1]);
  else if (/^\d+$/.test(sizeKopf) && res.status === 200) sizeBytes = Number(sizeKopf);
  if (!Number.isFinite(sizeBytes) || sizeBytes <= 0) {
    return { ok: false, status: 502, fehler: 'Dateigröße konnte nicht geprüft werden' };
  }
  return { ok: true, bytes, sizeBytes };
}

function jsonAntwort(res, status, body, extra) {
  const headers = {
    'Cache-Control': 'no-store',
    'Content-Type': 'application/json',
    'X-Content-Type-Options': 'nosniff',
    ...(extra || {}),
  };
  if (status === 405) headers.Allow = 'POST';
  if (res && typeof res.status === 'function') {
    for (const [k, v] of Object.entries(headers)) res.setHeader(k, v);
    return res.status(status).json(body);
  }
  return new Response(JSON.stringify(body), { status, headers });
}

export async function antwortFuer(req, env, fetchFn = fetch) {
  try {
    const method = String((req && req.method) || 'POST').toUpperCase();
    if (method !== 'POST') return { status: 405, headers: { Allow: 'POST' }, body: { fehler: 'nur POST' } };

    const zugang = zugangPruefen(req, env);
    if (!zugang.ok) return { status: zugang.status, body: { fehler: zugang.fehler } };

    const headers = (req && req.headers) || {};
    const typ = inhaltstyp(headers);
    if (!typ) return { status: 415, body: { fehler: 'Content-Type fehlt' } };

    let plan;
    if (typ === 'application/json') {
      const gelesen = await jsonBody(req);
      if (!gelesen.ok) return { status: gelesen.status || 400, body: { fehler: gelesen.fehler } };
      plan = anfragePruefen(gelesen.daten);
      if (!plan.ok) return { status: 400, body: { fehler: plan.fehler } };
    } else if (ERLAUBTE_MIME.includes(typ)) {
      const marke = markeNorm(kopfWert(headers, 'x-bot-marke'));
      if (!marke) return { status: 400, body: { fehler: 'Marke fehlt oder ist unbekannt' } };
      const mime = mimeUndNamePruefen(typ, kopfWert(headers, 'x-bot-dateiname') || ('datei' + ({
        'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp', 'image/gif': '.gif',
        'video/mp4': '.mp4', 'video/quicktime': '.mov', 'video/webm': '.webm',
      }[typ] || '')));
      if (!mime.ok) return { status: 400, body: { fehler: mime.fehler } };
      const bucket = bucketPruefen(kopfWert(headers, 'x-bot-bucket') || 'posting-medien');
      if (!bucket.ok) return { status: 400, body: { fehler: bucket.fehler } };
      const roh = await rohLesen(req, MAX_DIREKT_BYTES);
      if (roh && roh.zuGross) return { status: 413, body: { fehler: 'Direkt-Upload höchstens 4 MB, sonst modus signiert' } };
      const bytes = Buffer.isBuffer(roh) ? roh : Buffer.alloc(0);
      let pfad;
      const gewuenscht = kopfWert(headers, 'x-bot-pfad');
      if (gewuenscht) {
        pfad = pfadPruefen(gewuenscht);
        if (!pfad.ok) return { status: 400, body: { fehler: pfad.fehler } };
        if (pfad.marke !== marke) return { status: 400, body: { fehler: 'Pfad-Marke passt nicht zur Marke' } };
        if (pfad.mimeAusEndung !== mime.mime) return { status: 400, body: { fehler: 'Dateiendung passt nicht zum MIME-Typ' } };
      } else {
        pfad = pfadBauen({ marke, dateiname: mime.name, mime: mime.mime });
        if (!pfad.ok) return { status: 400, body: { fehler: pfad.fehler } };
      }
      plan = direktBytesPruefen({
        bucket: bucket.bucket, pfad: pfad.pfad, marke, mime: mime.mime, art: mime.art, name: mime.name, bytes,
      });
      if (!plan.ok) return { status: plan.fehler && /groß|4 MB/.test(plan.fehler) ? 413 : 400, body: { fehler: plan.fehler } };
    } else {
      return { status: 415, body: { fehler: 'Content-Type muss application/json oder ein erlaubter Medientyp sein' } };
    }

    const login = await anmelden({ env, fetchFn });
    if (!login.ok) return { status: login.status, body: { fehler: login.fehler } };

    if (plan.modus === 'direkt') {
      const hoch = await direktHochladen({
        fetchFn, sb: login.sb, token: login.token,
        bucket: plan.bucket, pfad: plan.pfad, mime: plan.mime, bytes: plan.bytes,
      });
      if (!hoch.ok) return { status: hoch.status, body: { fehler: hoch.fehler } };
      return {
        status: 200,
        body: antwortKoerper({
          modus: 'direkt', bucket: plan.bucket, pfad: plan.pfad, name: plan.name,
          mimeType: plan.mime, art: plan.art, sizeBytes: plan.sizeBytes, basis: login.sb.url,
        }),
      };
    }

    if (plan.modus === 'signiert') {
      const sig = await signierteUrl({
        fetchFn, sb: login.sb, token: login.token, bucket: plan.bucket, pfad: plan.pfad,
      });
      if (!sig.ok) return { status: sig.status, body: { fehler: sig.fehler } };
      return {
        status: 200,
        body: antwortKoerper({
          modus: 'signiert', bucket: plan.bucket, pfad: plan.pfad, name: plan.name,
          mimeType: plan.mime, art: plan.art, sizeBytes: plan.sizeBytes, basis: login.sb.url,
          signedUploadUrl: sig.signedUploadUrl, token: sig.token,
        }),
      };
    }

    const kopf = await objektKopf({
      fetchFn, sb: login.sb, token: login.token, bucket: plan.bucket, pfad: plan.pfad,
    });
    if (!kopf.ok) return { status: kopf.status, body: { fehler: kopf.fehler } };
    const groesse = groessePruefen(plan.mime, kopf.sizeBytes, 'signiert');
    if (!groesse.ok) {
      await objektLoeschen({
        fetchFn, sb: login.sb, token: login.token, bucket: plan.bucket, pfad: plan.pfad,
      });
      return { status: 413, body: { fehler: groesse.fehler } };
    }
    if (siehtAusWieText(kopf.bytes) || !magicPasst(kopf.bytes, plan.mime)) {
      await objektLoeschen({
        fetchFn, sb: login.sb, token: login.token, bucket: plan.bucket, pfad: plan.pfad,
      });
      return { status: 400, body: { fehler: 'Magic Bytes passen nicht zum MIME-Typ' } };
    }
    return {
      status: 200,
      body: antwortKoerper({
        modus: 'bestaetigen', bucket: plan.bucket, pfad: plan.pfad, name: plan.name,
        mimeType: plan.mime, art: plan.art, sizeBytes: kopf.sizeBytes, basis: login.sb.url,
      }),
    };
  } catch (e) {
    return sichereFehler(500, 'Upload fehlgeschlagen');
  }
}

export default async function handler(req, res) {
  const ergebnis = await antwortFuer(req, process.env);
  return jsonAntwort(res, ergebnis.status, ergebnis.body, ergebnis.headers);
}

export { envStand, jsonAntwort };
