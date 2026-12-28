/* Status, Notiz und Löschen eines Rohmaterial-Eintrags. DELETE entfernt danach den Blob. */
import { del } from '@vercel/blob';
import {
  L, leseBody, urlVon, pruefeMitglied, dbRuf, jsonAntwort,
} from '../../rohmaterial-api.mjs';

function idAus(req) {
  if (req.query && req.query.id) return String(req.query.id);
  const url = urlVon(req, '/api/rohmaterial/0');
  const teile = url.pathname.split('/').filter(Boolean);
  const i = teile.indexOf('rohmaterial');
  return i >= 0 ? teile[i + 1] : '';
}

export async function antwortFuer(req, env, fetchFn = fetch, blobDel = del) {
  const method = req.method || 'GET';
  const id = idAus(req);
  if (!/^\d+$/.test(id)) return { status: 400, body: { fehler: 'Ungültige Nummer' } };

  const zugang = await pruefeMitglied({ req, env, fetchFn });
  if (!zugang.ok) return { status: zugang.status, body: { fehler: zugang.fehler } };

  const gelesen = await dbRuf({
    env, fetchFn, token: zugang.token,
    pfad: '/rohmaterial_eingang?id=eq.' + id + '&select=*',
  });
  if (!gelesen.res.ok) {
    const fehlt = gelesen.res.status === 404 || /PGRST205|rohmaterial_eingang/i.test(JSON.stringify(gelesen.daten || ''));
    return { status: fehlt ? 503 : gelesen.res.status, body: { fehler: fehlt ? 'Migration 0029 fehlt noch' : 'Eintrag konnte nicht geladen werden' } };
  }
  const zeile = Array.isArray(gelesen.daten) ? gelesen.daten[0] : null;
  if (!zeile) return { status: 404, body: { fehler: 'Eintrag nicht gefunden' } };

  if (method === 'GET') {
    return { status: 200, body: { ok: true, eintrag: L.listeMitDownload([zeile])[0] } };
  }

  if (method === 'PATCH') {
    const body = await leseBody(req);
    const geprueft = L.patchFelder(body);
    if (!geprueft.ok) return { status: 400, body: { fehler: geprueft.fehler } };
    if (geprueft.felder.status) {
      const wechsel = L.statusWechsel(zeile.status, geprueft.felder.status);
      if (!wechsel.ok) return { status: 400, body: { fehler: wechsel.fehler } };
    }
    const geschrieben = await dbRuf({
      env, fetchFn, token: zugang.token,
      pfad: '/rohmaterial_eingang?id=eq.' + id,
      method: 'PATCH',
      body: geprueft.felder,
      prefer: 'return=representation',
    });
    if (!geschrieben.res.ok) return { status: geschrieben.res.status, body: { fehler: 'Änderung fehlgeschlagen' } };
    const neu = Array.isArray(geschrieben.daten) ? geschrieben.daten[0] : geschrieben.daten;
    return { status: 200, body: { ok: true, eintrag: neu } };
  }

  if (method === 'DELETE') {
    const stand = L.blobStand(env);
    if (!stand.bereit) return { status: 503, body: { fehler: 'Blob-Speicher ist noch nicht eingerichtet', fehlend: stand.fehlend } };
    try {
      await blobDel(zeile.blob_pathname || zeile.blob_url, { token: env.BLOB_READ_WRITE_TOKEN });
    } catch (e) {
      return { status: 502, body: { fehler: 'Blob konnte nicht gelöscht werden' } };
    }
    const weg = await dbRuf({
      env, fetchFn, token: zugang.token,
      pfad: '/rohmaterial_eingang?id=eq.' + id,
      method: 'DELETE',
      prefer: 'return=minimal',
    });
    if (!weg.res.ok) return { status: weg.res.status, body: { fehler: 'Eintrag konnte nicht gelöscht werden' } };
    return { status: 200, body: { ok: true } };
  }

  return { status: 405, body: { fehler: 'nur GET, PATCH oder DELETE' } };
}

export default async function handler(req, res) {
  const ergebnis = await antwortFuer(req, process.env);
  return jsonAntwort(res, ergebnis.status, ergebnis.body);
}

export { idAus };
