import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { antwortFuer as listeAntwort } from './api/rohmaterial/index.mjs';
import { antwortFuer as uploadAntwort } from './api/rohmaterial/upload.mjs';
import { antwortFuer as idAntwort } from './api/rohmaterial/[id].mjs';
import { antwortFuer as downloadAntwort } from './api/rohmaterial/[id]/download.mjs';

const require = createRequire(import.meta.url);
const L = require('./rohmaterial-logik.js');

function req(method, url, { token, body, query, headers } = {}) {
  return {
    method,
    url,
    query: query || {},
    headers: Object.assign(token ? { authorization: 'Bearer ' + token } : {}, headers || {}),
    body,
  };
}

function jsonRes(status, daten) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => daten,
    text: async () => JSON.stringify(daten),
  };
}

function fetchMitAuth({ darf = true, db } = {}) {
  return async (url, opt = {}) => {
    const u = String(url);
    if (u.includes('/auth/v1/user')) return jsonRes(200, { id: 'user-1' });
    if (u.includes('/rpc/ist_mitglied')) return jsonRes(200, darf);
    if (u.includes('/auth/v1/token')) return jsonRes(200, { access_token: 'technik' });
    if (typeof db === 'function') return db(u, opt);
    return jsonRes(500, { fehler: 'unerwartet ' + u });
  };
}

test('Dateiprüfung nimmt iPhone-Videos und lehnt anderes ab', () => {
  assert.equal(L.pruefeDatei({ name: 'Clip.MOV', type: '', size: 1200 }).ok, true);
  assert.equal(L.pruefeDatei({ name: 'Clip.MOV', type: '', size: 1200 }).content_type, 'video/quicktime');
  assert.equal(L.pruefeDatei({ name: 'a.mp4', type: 'video/mp4', size: 50 }).ok, true);
  assert.equal(L.pruefeDatei({ name: 'foto.jpg', type: 'image/jpeg', size: 50 }).ok, false);
  assert.equal(L.pruefeDatei({ name: 'leer.mov', type: 'video/quicktime', size: 0 }).ok, false);
  assert.equal(L.typErlaubt('application/octet-stream', 'IMG_1234.MOV'), true);
  assert.equal(L.typErlaubt('video/webm', 'clip.webm'), true);
});

test('Notiz fasst 2000 Zeichen, Upload und Patch kürzen darüber', () => {
  assert.equal(L.MAX_NOTIZ, 2000);
  const genau = 'Schnitt: '.repeat(250).slice(0, 2000);
  assert.equal(genau.length, 2000);
  assert.equal(L.notizSauber(genau), genau);
  assert.equal(L.notizSauber(genau + 'x').length, 2000);
  assert.equal(L.notizSauber('   '), 'Unsortiert / Auto');

  const gepatcht = L.patchFelder({ notiz: genau + 'mehr' });
  assert.equal(gepatcht.ok, true);
  assert.equal(gepatcht.felder.notiz.length, 2000);
  assert.equal(gepatcht.felder.notiz, genau);

  const payload = L.clientPayloadLesen(JSON.stringify({ notiz: 'y'.repeat(2500), marke: "brand-b" }));
  assert.equal(payload.ok, true);
  assert.equal(payload.daten.notiz.length, 2000);
  assert.equal(payload.daten.marke, "brand-b");

  const zeile = L.eintragPruefen({
    original_filename: 'Clip.MOV',
    blob_url: 'https://store.private.blob.vercel-storage.com/eingang/Clip.MOV',
    blob_pathname: 'eingang/Clip.MOV',
    content_type: 'video/quicktime',
    size_bytes: 99,
    notiz: 'z'.repeat(2200),
  });
  assert.equal(zeile.ok, true);
  assert.equal(zeile.zeile.notiz.length, 2000);
});

test('Speichern schickt die Notiz und die Marke nur bei Änderung', () => {
  const bisher = { id: 9, notiz: 'Unsortiert / Auto', marke: 'brand-a' };
  const nurNotiz = L.speicherBody(bisher, {
    notiz: 'Cutter: Hook in den ersten 3 Sekunden, Untertitel deutsch, 9:16',
    marke: 'brand-a',
  });
  assert.deepEqual(nurNotiz, {
    notiz: 'Cutter: Hook in den ersten 3 Sekunden, Untertitel deutsch, 9:16',
  });
  const mitMarke = L.speicherBody(bisher, { notiz: 'gleich', marke: "brand-b" });
  assert.equal(mitMarke.marke, "brand-b");
  const geleert = L.speicherBody(bisher, { notiz: 'gleich', marke: '' });
  assert.equal(geleert.marke, '');
});

test('Schublade zeigt Video-Vorschau über den Markenfeldern', () => {
  const html = L.kartenHtml([{
    id: 9,
    original_filename: 'Clip <neu>.MOV',
    size_bytes: 5 * 1024 * 1024,
    created_at: '2026-12-21T08:00:00Z',
    status: 'neu',
    marke: "brand-b",
    notiz: 'Hook & Untertitel',
    content_type: 'video/quicktime',
  }], () => '21.12.2026, 09:00');
  assert.match(html, /cms-vorschau/);
  assert.match(html, /<video[^>]*controls/);
  assert.match(html, /playsinline/);
  assert.match(html, /preload="metadata"/);
  assert.match(html, /data-vorschau="9"/);
  assert.match(html, /Im neuen Tab öffnen/);
  const vorschau = html.indexOf('cms-vorschau');
  const marke = html.indexOf('Marke');
  assert.ok(vorschau >= 0 && marke > vorschau);
});

test('Karten zeigen Notizfeld, Marke und Speichern', () => {
  const html = L.kartenHtml([{
    id: 9,
    original_filename: 'Clip <neu>.MOV',
    size_bytes: 5 * 1024 * 1024,
    created_at: '2026-12-21T08:00:00Z',
    status: 'neu',
    marke: "brand-b",
    notiz: 'Hook & Untertitel',
  }], () => '21.12.2026, 09:00');
  assert.match(html, /Notiz \/ Anforderungen ans Cutter-Team/);
  assert.match(html, /maxlength="2000"/);
  assert.match(html, /data-notiz="9"/);
  assert.match(html, /data-save="9">Speichern/);
  assert.match(html, /data-marke="9"/);
  assert.match(html, /value="brand-b" selected/);
  assert.match(html, /Hook &amp; Untertitel/);
  assert.match(html, /Clip &lt;neu&gt;\.MOV/);
  assert.equal(L.kartenHtml([]), '<p class="leer">Noch kein Rohmaterial eingegangen.</p>');
});

test('Statuswechsel und Patch-Felder', () => {
  assert.equal(L.statusWechsel('neu', 'in_bearbeitung').ok, true);
  assert.equal(L.statusWechsel('neu', 'fertig').ok, false);
  const p = L.patchFelder({ status: 'geschnitten', notiz: 'Schnitt fertig' });
  assert.equal(p.ok, true);
  assert.equal(p.felder.status, 'geschnitten');
  assert.ok(p.felder.processed_at);
  const zurueck = L.patchFelder({ status: 'neu' });
  assert.equal(zurueck.felder.processed_at, null);
  assert.equal(L.patchFelder({ blob_url: 'x' }).ok, false);
});

test('Blob-Stand und Pfade', () => {
  assert.deepEqual(L.blobStand({}).fehlend, ['BLOB_READ_WRITE_TOKEN']);
  assert.equal(L.blobStand({ BLOB_READ_WRITE_TOKEN: 'x' }).bereit, true);
  assert.equal(L.pfadOk('eingang/Clip.MOV'), true);
  assert.equal(L.pfadOk('geheim/x'), false);
  assert.equal(L.pfadOk('eingang/../x'), false);
  const eintrag = L.eintragPruefen({
    original_filename: 'Clip.MOV',
    blob_url: 'https://store.private.blob.vercel-storage.com/eingang/Clip.MOV',
    blob_pathname: 'eingang/Clip.MOV',
    content_type: 'video/quicktime',
    size_bytes: 99,
  });
  assert.equal(eintrag.ok, true);
  assert.equal(eintrag.zeile.status, 'neu');
  assert.equal(eintrag.zeile.notiz, 'Unsortiert / Auto');
});

test('Liste ohne Login ist zu', async () => {
  const r = await listeAntwort(req('GET', '/api/rohmaterial?status=neu'), {}, async () => jsonRes(401, {}));
  assert.equal(r.status, 401);
});

test('Liste mit Login liefert Download-Pfade', async () => {
  const fetchFn = fetchMitAuth({
    db: async (u) => {
      if (u.includes('/rohmaterial_eingang')) {
        return jsonRes(200, [{ id: 7, original_filename: 'Clip.MOV', status: 'neu', size_bytes: 10 }]);
      }
      return jsonRes(404, {});
    },
  });
  const r = await listeAntwort(req('GET', '/api/rohmaterial?status=neu', { token: 't' }), {}, fetchFn);
  assert.equal(r.status, 200);
  assert.equal(r.body.eintraege[0].download_url, '/api/rohmaterial/7/download');
});

test('PATCH prüft Status und schreibt nur erlaubte Felder', async () => {
  let gesehen = null;
  const fetchFn = fetchMitAuth({
    db: async (u, opt) => {
      if ((opt.method || 'GET') === 'GET' && u.includes('id=eq.3')) {
        return jsonRes(200, [{ id: 3, status: 'neu', blob_pathname: 'eingang/a.mov' }]);
      }
      if (opt.method === 'PATCH') {
        gesehen = JSON.parse(opt.body);
        return jsonRes(200, [{ id: 3, status: gesehen.status }]);
      }
      return jsonRes(404, {});
    },
  });
  const schlecht = await idAntwort(req('PATCH', '/api/rohmaterial/3', { token: 't', body: { status: 'fertig' }, query: { id: '3' } }), {}, fetchFn);
  assert.equal(schlecht.status, 400);
  const gut = await idAntwort(req('PATCH', '/api/rohmaterial/3', { token: 't', body: { status: 'in_bearbeitung' }, query: { id: '3' } }), {}, fetchFn);
  assert.equal(gut.status, 200);
  assert.equal(gesehen.status, 'in_bearbeitung');
  assert.equal(gesehen.blob_url, undefined);
});

test('PATCH schreibt Notiz und geänderte Marke, kürzt über 2000 Zeichen', async () => {
  let gesehen = null;
  const fetchFn = fetchMitAuth({
    db: async (u, opt) => {
      if ((opt.method || 'GET') === 'GET' && u.includes('id=eq.9')) {
        return jsonRes(200, [{ id: 9, status: 'neu', notiz: 'Unsortiert / Auto', marke: null, blob_pathname: 'eingang/a.mov' }]);
      }
      if (opt.method === 'PATCH') {
        gesehen = JSON.parse(opt.body);
        return jsonRes(200, [{ id: 9, status: 'neu', notiz: gesehen.notiz, marke: gesehen.marke ?? null }]);
      }
      return jsonRes(404, {});
    },
  });
  const notiz = 'Cutter: ersten 3 Sekunden als Hook, Untertitel deutsch, Format 9:16';
  const r = await idAntwort(req('PATCH', '/api/rohmaterial/9', {
    token: 't',
    body: { notiz, marke: 'brand-a' },
    query: { id: '9' },
  }), {}, fetchFn);
  assert.equal(r.status, 200);
  assert.equal(gesehen.notiz, notiz);
  assert.equal(gesehen.marke, 'brand-a');
  assert.equal(gesehen.status, undefined);
  assert.equal(gesehen.blob_url, undefined);
  assert.equal(r.body.eintrag.notiz, notiz);

  const nurNotiz = await idAntwort(req('PATCH', '/api/rohmaterial/9', {
    token: 't',
    body: { notiz: 'nur die Anforderung' },
    query: { id: '9' },
  }), {}, fetchFn);
  assert.equal(nurNotiz.status, 200);
  assert.equal(gesehen.notiz, 'nur die Anforderung');
  assert.equal(gesehen.marke, undefined);

  const zuLang = 'n'.repeat(2500);
  const gekuerzt = await idAntwort(req('PATCH', '/api/rohmaterial/9', {
    token: 't',
    body: { notiz: zuLang },
    query: { id: '9' },
  }), {}, fetchFn);
  assert.equal(gekuerzt.status, 200);
  assert.equal(gesehen.notiz, 'n'.repeat(2000));
  assert.equal(gekuerzt.body.eintrag.notiz.length, 2000);
});

test('Upload-Route ohne Token richtet nichts ein', async () => {
  const r = await uploadAntwort(req('POST', '/api/rohmaterial/upload', { body: { type: 'blob.generate-client-token', payload: { pathname: 'eingang/a.mov' } } }), {}, async () => jsonRes(401, {}));
  assert.equal(r.status, 503);
  assert.deepEqual(r.body.fehlend, ['BLOB_READ_WRITE_TOKEN']);
});

test('Upload-Route ohne Login vergibt keinen Client-Token', async () => {
  const env = { BLOB_READ_WRITE_TOKEN: 'vercel_blob_rw_test_store_secret' };
  const r = await uploadAntwort(
    req('POST', '/api/rohmaterial/upload', {
      body: { type: 'blob.generate-client-token', payload: { pathname: 'eingang/a.mov', multipart: true, clientPayload: '{}' } },
    }),
    env,
    async () => jsonRes(401, {}),
  );
  assert.equal(r.status, 401);
});

test('Download ohne Login streamt nichts', async () => {
  const r = await downloadAntwort(req('GET', '/api/rohmaterial/3/download', { query: { id: '3' } }), { BLOB_READ_WRITE_TOKEN: 'x' }, async () => jsonRes(401, {}));
  assert.equal(r.status, 401);
});

test('Download mit inline spielt im Browser und reicht Range weiter', async () => {
  const gesehen = [];
  const fetchFn = fetchMitAuth({
    db: async (u) => {
      if (u.includes('/rohmaterial_eingang')) {
        return jsonRes(200, [{
          id: 3, original_filename: 'Clip.MOV', blob_pathname: 'eingang/Clip.MOV',
          blob_url: 'https://store.private.blob.vercel-storage.com/eingang/Clip.MOV',
          content_type: 'video/quicktime',
        }]);
      }
      return jsonRes(404, {});
    },
  });
  const stream = new ReadableStream({ start(c) { c.enqueue(new Uint8Array([1, 2, 3])); c.close(); } });
  const r = await downloadAntwort(
    req('GET', '/api/rohmaterial/3/download?inline=1', {
      token: 't',
      query: { id: '3', inline: '1' },
      headers: { range: 'bytes=0-1' },
    }),
    { BLOB_READ_WRITE_TOKEN: 'tok' },
    fetchFn,
    async (pfad, opt) => {
      gesehen.push({ pfad, range: opt && opt.headers && (opt.headers.Range || opt.headers.range) });
      return {
        statusCode: 200,
        stream,
        blob: { contentType: 'video/quicktime', size: 3 },
        headers: new Headers({ 'content-type': 'video/quicktime', 'accept-ranges': 'bytes', 'content-length': '3' }),
      };
    },
  );
  assert.equal(r.status, 200);
  assert.match(r.headers['Content-Disposition'], /^inline;/);
  assert.equal(gesehen[0].pfad, 'eingang/Clip.MOV');
});

test('Vorschau-Ticket erlaubt Abspielen ohne Bearer im Video-Tag', async () => {
  const env = { BLOB_READ_WRITE_TOKEN: 'tok-secret' };
  const ticket = L.vorschauTicket(3, env.BLOB_READ_WRITE_TOKEN, Date.now() + 60_000, 'eingang/Clip.MOV');
  assert.equal(L.vorschauTicketOk(3, ticket, env.BLOB_READ_WRITE_TOKEN, 'eingang/Clip.MOV'), true);
  assert.equal(L.vorschauTicketOk(4, ticket, env.BLOB_READ_WRITE_TOKEN, 'eingang/Clip.MOV'), false);
  assert.equal(L.vorschauTicketOk(3, ticket, 'anderes', 'eingang/Clip.MOV'), false);

  const fetchFn = fetchMitAuth({
    db: async (u) => {
      if (u.includes('/rohmaterial_eingang')) {
        return jsonRes(200, [{
          id: 3, original_filename: 'Clip.MOV', blob_pathname: 'eingang/Clip.MOV',
          blob_url: 'https://store.private.blob.vercel-storage.com/eingang/Clip.MOV',
          content_type: 'video/quicktime',
        }]);
      }
      return jsonRes(404, {});
    },
  });
  const stream = new ReadableStream({ start(c) { c.close(); } });
  const ohneLogin = await downloadAntwort(
    req('GET', '/api/rohmaterial/3/download?inline=1&ticket=' + encodeURIComponent(ticket) + '&pfad=' + encodeURIComponent('eingang/Clip.MOV'), {
      query: { id: '3', inline: '1', ticket, pfad: 'eingang/Clip.MOV' },
    }),
    env,
    fetchFn,
    async () => ({
      statusCode: 200,
      stream,
      blob: { contentType: 'video/quicktime', size: 0 },
      headers: new Headers(),
    }),
  );
  assert.equal(ohneLogin.status, 200);
  assert.match(ohneLogin.headers['Content-Disposition'], /^inline;/);
});

test('DELETE löscht Blob und Zeile', async () => {
  let geloescht = '';
  const fetchFn = fetchMitAuth({
    db: async (u, opt) => {
      if ((opt.method || 'GET') === 'GET') {
        return jsonRes(200, [{ id: 4, blob_pathname: 'eingang/a.mov', blob_url: 'https://x.private.blob.vercel-storage.com/eingang/a.mov' }]);
      }
      if (opt.method === 'DELETE') return jsonRes(204, null);
      return jsonRes(404, {});
    },
  });
  const r = await idAntwort(
    req('DELETE', '/api/rohmaterial/4', { token: 't', query: { id: '4' } }),
    { BLOB_READ_WRITE_TOKEN: 'tok' },
    fetchFn,
    async (pfad) => { geloescht = pfad; },
  );
  assert.equal(r.status, 200);
  assert.equal(geloescht, 'eingang/a.mov');
});
