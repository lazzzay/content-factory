/* Kurzes Abspiel-Ticket für die Rohmaterial-Schublade. Das Video-Tag kann
   keinen Authorization-Kopf setzen, deshalb kommt danach der Stream mit Ticket. */
import {
  L, urlVon, pruefeMitglied, dbRuf, jsonAntwort,
} from '../../../rohmaterial-api.mjs';

function idAus(req) {
  if (req.query && req.query.id) return String(req.query.id);
  const url = urlVon(req, '/api/rohmaterial/0/vorschau');
  const teile = url.pathname.split('/').filter(Boolean);
  const i = teile.indexOf('rohmaterial');
  return i >= 0 ? teile[i + 1] : '';
}

export async function antwortFuer(req, env, fetchFn = fetch) {
  if ((req.method || 'GET') !== 'GET') return { status: 405, body: { fehler: 'nur GET' } };
  const id = idAus(req);
  if (!/^\d+$/.test(id)) return { status: 400, body: { fehler: 'Ungültige Nummer' } };

  const zugang = await pruefeMitglied({ req, env, fetchFn });
  if (!zugang.ok) return { status: zugang.status, body: { fehler: zugang.fehler } };

  const stand = L.blobStand(env);
  if (!stand.bereit) return { status: 503, body: { fehler: 'Blob-Speicher ist noch nicht eingerichtet', fehlend: stand.fehlend } };

  const gelesen = await dbRuf({
    env, fetchFn, token: zugang.token,
    pfad: '/rohmaterial_eingang?id=eq.' + id + '&select=id,original_filename,blob_pathname,content_type',
  });
  if (!gelesen.res.ok) {
    const fehlt = gelesen.res.status === 404 || /PGRST205|rohmaterial_eingang/i.test(JSON.stringify(gelesen.daten || ''));
    return { status: fehlt ? 503 : gelesen.res.status, body: { fehler: fehlt ? 'Migration 0029 fehlt noch' : 'Eintrag konnte nicht geladen werden' } };
  }
  const zeile = Array.isArray(gelesen.daten) ? gelesen.daten[0] : null;
  if (!zeile) return { status: 404, body: { fehler: 'Eintrag nicht gefunden' } };
  if (!L.pfadOk(zeile.blob_pathname)) return { status: 400, body: { fehler: 'Ungültiger Blob-Pfad' } };

  const exp = Date.now() + 60 * 60 * 1000;
  const ticket = L.vorschauTicket(id, env.BLOB_READ_WRITE_TOKEN, exp, zeile.blob_pathname);
  const url = '/api/rohmaterial/' + id + '/download?inline=1'
    + '&ticket=' + encodeURIComponent(ticket)
    + '&pfad=' + encodeURIComponent(zeile.blob_pathname);
  return {
    status: 200,
    body: {
      url,
      content_type: zeile.content_type || '',
      dateiname: zeile.original_filename || 'video',
    },
  };
}

export default async function handler(req, res) {
  const ergebnis = await antwortFuer(req, process.env);
  return jsonAntwort(res, ergebnis.status, ergebnis.body);
}
