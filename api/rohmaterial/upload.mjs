/* Client-Upload für den privaten Blob-Store. handleUpload prüft den Client-Token,
   onBeforeGenerateToken prüft denselben CMS-Login wie der Rest der App. */
import { handleUpload } from '@vercel/blob/client';
import {
  L, leseBody, pruefeMitglied, technikToken, eintragSchreiben, jsonAntwort,
} from '../../rohmaterial-api.mjs';

async function webhookEintragen({ env, fetchFn, blob, tokenPayload }) {
  const geprueft = L.eintragPruefen(L.eintragAusUpload(blob, tokenPayload));
  if (!geprueft.ok) throw new Error(geprueft.fehler);
  const token = await technikToken({ env, fetchFn });
  if (!token) return;
  const geschrieben = await eintragSchreiben({ env, fetchFn, token, zeile: geprueft.zeile });
  if (!geschrieben.ok && geschrieben.status !== 503) {
    throw new Error(geschrieben.fehler || 'Eintrag fehlgeschlagen');
  }
}

export async function antwortFuer(req, env, fetchFn = fetch) {
  if ((req.method || 'POST') !== 'POST') {
    return { status: 405, body: { fehler: 'nur POST' } };
  }
  const stand = L.blobStand(env);
  if (!stand.bereit) {
    return { status: 503, body: { fehler: 'Blob-Speicher ist noch nicht eingerichtet', fehlend: stand.fehlend } };
  }
  const body = await leseBody(req);
  try {
    const jsonResponse = await handleUpload({
      body,
      request: req,
      token: env.BLOB_READ_WRITE_TOKEN,
      onBeforeGenerateToken: async (pathname, clientPayload) => {
        const zugang = await pruefeMitglied({ req, env, fetchFn });
        if (!zugang.ok) throw new Error(zugang.fehler);
        if (!L.pfadOk(pathname)) throw new Error('Ungültiger Blob-Pfad');
        const extra = L.clientPayloadLesen(clientPayload);
        if (!extra.ok) throw new Error(extra.fehler);
        if (extra.daten.original_filename && !L.typErlaubt(extra.daten.content_type, extra.daten.original_filename)) {
          throw new Error('Nur Videos (MOV, MP4, M4V)');
        }
        return {
          allowedContentTypes: L.ERLAUBTE_TYPEN.concat(['video/*']),
          maximumSizeInBytes: L.MAX_BYTES,
          addRandomSuffix: true,
          tokenPayload: JSON.stringify({
            original_filename: extra.daten.original_filename,
            content_type: extra.daten.content_type,
            size_bytes: extra.daten.size_bytes,
            notiz: extra.daten.notiz,
            marke: extra.daten.marke,
          }),
        };
      },
      onUploadCompleted: async ({ blob, tokenPayload }) => {
        await webhookEintragen({ env, fetchFn, blob, tokenPayload });
      },
    });
    return { status: 200, body: jsonResponse };
  } catch (error) {
    const msg = String(error && error.message ? error.message : error).slice(0, 180);
    const status = /Nicht angemeldet/.test(msg) ? 401 : /nicht freigegeben|Kein Zugang/.test(msg) ? 403 : 400;
    return { status, body: { fehler: msg } };
  }
}

export default async function handler(req, res) {
  const ergebnis = await antwortFuer(req, process.env);
  return jsonAntwort(res, ergebnis.status, ergebnis.body);
}
