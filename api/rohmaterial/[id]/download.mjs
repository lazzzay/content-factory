/* Privaten Blob nach CMS-Login streamen. Die Blob-URL allein reicht nicht.
   inline=1 spielt im Browser, Range bleibt erhalten. Ein kurzes Ticket erlaubt
   dem Video-Tag denselben Stream ohne Authorization-Kopf. */
import { Readable } from 'node:stream';
import { get } from '@vercel/blob';
import {
  L, urlVon, pruefeMitglied, dbRuf, jsonAntwort, kopfWert,
} from '../../../rohmaterial-api.mjs';

function idAus(req) {
  if (req.query && req.query.id) return String(req.query.id);
  const url = urlVon(req, '/api/rohmaterial/0/download');
  const teile = url.pathname.split('/').filter(Boolean);
  const i = teile.indexOf('rohmaterial');
  return i >= 0 ? teile[i + 1] : '';
}

function queryVon(req) {
  const url = urlVon(req, '/api/rohmaterial/0/download');
  const q = Object.assign({}, req.query || {});
  for (const [k, v] of url.searchParams.entries()) if (q[k] == null) q[k] = v;
  return q;
}

function kopfAus(headers, name) {
  if (!headers) return '';
  if (typeof headers.get === 'function') return headers.get(name) || '';
  return headers[name] || headers[name.toLowerCase()] || '';
}

export async function antwortFuer(req, env, fetchFn = fetch, blobGet = get) {
  if ((req.method || 'GET') !== 'GET') return { status: 405, body: { fehler: 'nur GET' } };
  const id = idAus(req);
  if (!/^\d+$/.test(id)) return { status: 400, body: { fehler: 'Ungültige Nummer' } };

  const q = queryVon(req);
  const inline = String(q.inline || '') === '1';
  const ticket = String(q.ticket || '');
  const ticketPfad = String(q.pfad || '');
  const secret = env && env.BLOB_READ_WRITE_TOKEN;
  const ticketOk = ticket && secret && L.vorschauTicketOk(id, ticket, secret, ticketPfad);

  let zeile = null;
  if (ticketOk) {
    if (!L.pfadOk(ticketPfad)) return { status: 400, body: { fehler: 'Ungültiger Blob-Pfad' } };
    zeile = { original_filename: 'video', blob_pathname: ticketPfad, content_type: '' };
  } else {
    const zugang = await pruefeMitglied({ req, env, fetchFn });
    if (!zugang.ok) return { status: zugang.status, body: { fehler: zugang.fehler } };

    const stand = L.blobStand(env);
    if (!stand.bereit) return { status: 503, body: { fehler: 'Blob-Speicher ist noch nicht eingerichtet', fehlend: stand.fehlend } };

    const gelesen = await dbRuf({
      env, fetchFn, token: zugang.token,
      pfad: '/rohmaterial_eingang?id=eq.' + id + '&select=id,original_filename,blob_pathname,blob_url,content_type',
    });
    if (!gelesen.res.ok) {
      const fehlt = gelesen.res.status === 404 || /PGRST205|rohmaterial_eingang/i.test(JSON.stringify(gelesen.daten || ''));
      return { status: fehlt ? 503 : gelesen.res.status, body: { fehler: fehlt ? 'Migration 0029 fehlt noch' : 'Eintrag konnte nicht geladen werden' } };
    }
    zeile = Array.isArray(gelesen.daten) ? gelesen.daten[0] : null;
    if (!zeile) return { status: 404, body: { fehler: 'Eintrag nicht gefunden' } };
  }

  const stand = L.blobStand(env);
  if (!stand.bereit) return { status: 503, body: { fehler: 'Blob-Speicher ist noch nicht eingerichtet', fehlend: stand.fehlend } };

  const range = kopfWert(req.headers, 'range');
  const result = await blobGet(zeile.blob_pathname || zeile.blob_url, {
    access: 'private',
    token: env.BLOB_READ_WRITE_TOKEN,
    headers: range ? { Range: range } : undefined,
  });
  if (!result || (result.statusCode !== 200 && result.statusCode !== 206) || !result.stream) {
    return { status: 404, body: { fehler: 'Datei nicht gefunden' } };
  }
  const dateiname = String(zeile.original_filename || 'video').replace(/"/g, '');
  const headers = {
    'Content-Type': (result.blob && result.blob.contentType) || zeile.content_type || 'application/octet-stream',
    'Content-Disposition': (inline ? 'inline' : 'attachment') + '; filename="' + dateiname + '"',
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'private, no-store',
    'Accept-Ranges': 'bytes',
  };
  const laenge = kopfAus(result.headers, 'content-length') || (result.blob && result.blob.size != null ? String(result.blob.size) : '');
  const bereich = kopfAus(result.headers, 'content-range');
  if (laenge) headers['Content-Length'] = laenge;
  if (bereich) headers['Content-Range'] = bereich;
  return {
    status: bereich || result.statusCode === 206 ? 206 : 200,
    stream: result.stream,
    headers,
  };
}

export default async function handler(req, res) {
  const ergebnis = await antwortFuer(req, process.env);
  if (ergebnis.stream) {
    if (res && typeof res.status === 'function') {
      res.statusCode = ergebnis.status || 200;
      for (const [k, v] of Object.entries(ergebnis.headers)) res.setHeader(k, v);
      Readable.fromWeb(ergebnis.stream).pipe(res);
      return;
    }
    return new Response(ergebnis.stream, { status: ergebnis.status || 200, headers: ergebnis.headers });
  }
  return jsonAntwort(res, ergebnis.status, ergebnis.body);
}
