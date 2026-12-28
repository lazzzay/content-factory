/* Liste und Eintrag für den Rohmaterial-Eingang. GET liefert optional Download-Pfade
   für den Worker. POST trägt einen fertigen Client-Upload in Supabase ein. */
import {
  L, leseBody, urlVon, pruefeMitglied, dbRuf, eintragSchreiben, jsonAntwort,
} from '../../rohmaterial-api.mjs';

export async function antwortFuer(req, env, fetchFn = fetch) {
  const method = req.method || 'GET';
  const url = urlVon(req, '/api/rohmaterial');
  if (method === 'GET' && url.searchParams.get('stand') === '1') {
    const zugang = await pruefeMitglied({ req, env, fetchFn });
    if (!zugang.ok) return { status: zugang.status, body: { fehler: zugang.fehler } };
    const blob = L.blobStand(env);
    const probe = await dbRuf({
      env, fetchFn, token: zugang.token,
      pfad: '/rohmaterial_eingang?select=id&limit=1',
    });
    const tabelle = probe.res.ok;
    return {
      status: 200,
      body: {
        blob_bereit: blob.bereit,
        fehlend: blob.fehlend,
        tabelle,
        hinweis: tabelle ? '' : 'Migration 0029 fehlt noch',
      },
    };
  }

  const zugang = await pruefeMitglied({ req, env, fetchFn });
  if (!zugang.ok) return { status: zugang.status, body: { fehler: zugang.fehler } };

  if (method === 'GET') {
    const status = url.searchParams.get('status');
    if (status && !L.statusOk(status)) return { status: 400, body: { fehler: 'Unbekannter Status' } };
    const limit = Math.min(200, Math.max(1, Number(url.searchParams.get('limit') || 80) || 80));
    const q = new URLSearchParams({
      select: 'id,original_filename,blob_url,blob_pathname,content_type,size_bytes,marke,notiz,status,created_at,updated_at,processed_at',
      order: 'created_at.desc',
      limit: String(limit),
    });
    if (status) q.set('status', 'eq.' + status);
    const gelesen = await dbRuf({ env, fetchFn, token: zugang.token, pfad: '/rohmaterial_eingang?' + q.toString() });
    if (!gelesen.res.ok) {
      const fehlt = gelesen.res.status === 404 || /PGRST205|rohmaterial_eingang/i.test(JSON.stringify(gelesen.daten || ''));
      return { status: fehlt ? 503 : gelesen.res.status, body: { fehler: fehlt ? 'Migration 0029 fehlt noch' : 'Liste konnte nicht geladen werden' } };
    }
    const zeilen = L.listeMitDownload(Array.isArray(gelesen.daten) ? gelesen.daten : []);
    return { status: 200, body: { ok: true, eintraege: zeilen } };
  }

  if (method === 'POST') {
    const body = await leseBody(req);
    const geprueft = L.eintragPruefen(body);
    if (!geprueft.ok) return { status: 400, body: { fehler: geprueft.fehler } };
    const geschrieben = await eintragSchreiben({
      env, fetchFn, token: zugang.token, zeile: geprueft.zeile,
    });
    if (!geschrieben.ok) return { status: geschrieben.status, body: { fehler: geschrieben.fehler } };
    return { status: geschrieben.vorhanden ? 200 : 201, body: { ok: true, eintrag: geschrieben.zeile } };
  }

  return { status: 405, body: { fehler: 'nur GET oder POST' } };
}

export default async function handler(req, res) {
  const ergebnis = await antwortFuer(req, process.env);
  return jsonAntwort(res, ergebnis.status, ergebnis.body);
}
