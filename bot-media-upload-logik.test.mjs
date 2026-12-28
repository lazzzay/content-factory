import test from 'node:test';
import assert from 'node:assert/strict';
import {
  zugangPruefen, envStand, gleich, bucketPruefen, mimeUndNamePruefen, pfadPruefen,
  pfadBauen, magicMime, magicPasst, anfragePruefen, antwortKoerper, groessePruefen,
  publicUrlFuer, MAX_DIREKT_BYTES, MAX_BILD_BYTES, MAX_VIDEO_BYTES,
} from './bot-media-upload-logik.mjs';
import { antwortFuer, jsonAntwort } from './api/bot-media-upload.mjs';

const TOKEN = 'bot-upload-test-token-32chars!!!';
const ENV = {
  BOT_MEDIA_UPLOAD_TOKEN: TOKEN,
  POSTING_URL: 'https://example.supabase.co',
  POSTING_ANON_KEY: 'anon-test-key',
  POSTING_EMAIL: 'technik@example.com',
  POSTING_PASSWORT: 'geheim',
};

const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0xff, 0xd9]);
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d]);
const GIF = Buffer.from('GIF89a' + '\x00'.repeat(10));
const WEBP = Buffer.concat([Buffer.from('RIFF'), Buffer.from([0x10, 0x00, 0x00, 0x00]), Buffer.from('WEBP'), Buffer.alloc(8)]);
const MP4 = Buffer.concat([Buffer.from([0x00, 0x00, 0x00, 0x18]), Buffer.from('ftypisom'), Buffer.alloc(8)]);
const SVG = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>');
const HTML = Buffer.from('<!DOCTYPE html><html><body>x</body></html>');

function req({ method, headers, body } = {}) {
  return {
    method: method || 'POST',
    headers: headers || {},
    body,
  };
}

function jsonReq(daten, extraHeaders) {
  return req({
    headers: {
      authorization: 'Bearer ' + TOKEN,
      'content-type': 'application/json',
      ...(extraHeaders || {}),
    },
    body: daten,
  });
}

function fetchMock(schritte) {
  const aufrufe = [];
  const fn = async (url, init) => {
    aufrufe.push({ url: String(url), init: init || {} });
    const next = schritte.shift();
    if (!next) throw new Error('unerwarteter Aufruf ' + url);
    return {
      ok: next.ok !== false && (next.status || 200) < 400,
      status: next.status || 200,
      headers: { get: (n) => (next.headers && next.headers[n]) || null },
      json: async () => next.json || {},
      text: async () => next.text || JSON.stringify(next.json || {}),
      arrayBuffer: async () => (next.bytes || Buffer.alloc(0)).buffer.slice(
        (next.bytes || Buffer.alloc(0)).byteOffset,
        (next.bytes || Buffer.alloc(0)).byteOffset + (next.bytes || Buffer.alloc(0)).byteLength,
      ),
    };
  };
  fn.aufrufe = aufrufe;
  return fn;
}

test('ohne Token-Geheimnis oder ohne Speicher-Zugang bleibt der Endpunkt zu', () => {
  assert.equal(envStand({}).bereit, false);
  assert.equal(zugangPruefen(req({ headers: { authorization: 'Bearer x' } }), {}).status, 503);
  assert.equal(zugangPruefen(req({ headers: { authorization: 'Bearer ' + TOKEN } }), { BOT_MEDIA_UPLOAD_TOKEN: TOKEN }).status, 503);
});

test('fehlender oder falscher Token ist 401, Bearer und Header-Token gelten', () => {
  assert.equal(zugangPruefen(req({ headers: {} }), ENV).status, 401);
  assert.equal(zugangPruefen(req({ headers: { authorization: 'Bearer falsch' } }), ENV).status, 401);
  assert.equal(zugangPruefen(req({ headers: { authorization: 'Bearer ' + TOKEN } }), ENV).ok, true);
  assert.equal(zugangPruefen(req({ headers: { 'x-bot-upload-token': TOKEN } }), ENV).ok, true);
  assert.equal(gleich('abc', 'abc'), true);
  assert.equal(gleich('abc', 'abd'), false);
  assert.equal(gleich('kurz', 'laenger-als-kurz'), false);
});

test('nur posting-medien und social-media sind erlaubt', () => {
  assert.equal(bucketPruefen('posting-medien').ok, true);
  assert.equal(bucketPruefen('social-media').oeffentlich, true);
  assert.equal(bucketPruefen('content-medien').ok, false);
  assert.equal(bucketPruefen('avatars').ok, false);
});

test('MIME, Endung, SVG, HTML und Magic Bytes', () => {
  assert.equal(mimeUndNamePruefen('image/jpeg', 'slide.jpg').ok, true);
  assert.equal(mimeUndNamePruefen('image/svg+xml', 'x.svg').ok, false);
  assert.equal(mimeUndNamePruefen('text/html', 'x.html').ok, false);
  assert.equal(mimeUndNamePruefen('application/javascript', 'x.js').ok, false);
  assert.equal(mimeUndNamePruefen('image/jpeg', 'slide.png').ok, false);
  assert.equal(mimeUndNamePruefen('image/png', '../x.png').ok, false);
  assert.equal(magicMime(JPEG), 'image/jpeg');
  assert.equal(magicMime(PNG), 'image/png');
  assert.equal(magicMime(GIF), 'image/gif');
  assert.equal(magicMime(WEBP), 'image/webp');
  assert.equal(magicMime(MP4), 'video/mp4');
  assert.equal(magicPasst(JPEG, 'image/jpeg'), true);
  assert.equal(magicPasst(PNG, 'image/jpeg'), false);
  assert.equal(magicPasst(SVG, 'image/png'), false);
  assert.equal(magicPasst(HTML, 'image/jpeg'), false);
});

test('Pfad-Allowlist blockt Traversal, führende Slashes und fremde Präfixe', () => {
  assert.equal(pfadPruefen('bot/brand-b/2026-12-23/abc-slide.jpg').ok, true);
  assert.equal(pfadPruefen('../bot/brand-b/x.jpg').ok, false);
  assert.equal(pfadPruefen('/bot/brand-b/2026-12-23/x.jpg').ok, false);
  assert.equal(pfadPruefen('bot/brand-b/../../etc/passwd').ok, false);
  assert.equal(pfadPruefen('bot/brand-b/2026-12-23/x y.jpg').ok, false);
  assert.equal(pfadPruefen('carousels/pilot/slide.jpg').ok, false);
  assert.equal(pfadPruefen('bot/fremd/2026-12-23/x.jpg').ok, false);
  const gebaut = pfadBauen({ marke: "brand-b", dateiname: 'Slide 1.PNG', mime: 'image/png', id: 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee', tag: '2026-12-23' });
  assert.equal(gebaut.ok, true);
  assert.equal(gebaut.pfad, 'bot/brand-b/2026-12-23/aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee-Slide-1.png');
});

test('Größen: Bild 20 MB, Video 150 MB, direkt höchstens 4 MB', () => {
  assert.equal(groessePruefen('image/jpeg', MAX_BILD_BYTES, 'signiert').ok, true);
  assert.equal(groessePruefen('image/jpeg', MAX_BILD_BYTES + 1, 'signiert').ok, false);
  assert.equal(groessePruefen('video/mp4', MAX_VIDEO_BYTES, 'signiert').ok, true);
  assert.equal(groessePruefen('video/mp4', MAX_VIDEO_BYTES + 1, 'signiert').ok, false);
  assert.equal(groessePruefen('image/jpeg', MAX_DIREKT_BYTES, 'direkt').ok, true);
  assert.equal(groessePruefen('image/jpeg', MAX_DIREKT_BYTES + 1, 'direkt').ok, false);
});

test('Direkt- und Signiert-Vertrag für posting_beitraege.medien', () => {
  const direkt = antwortKoerper({
    modus: 'direkt', bucket: 'posting-medien', pfad: 'bot/brand-c/2026-12-23/id-slide.jpg',
    name: 'slide.jpg', mimeType: 'image/jpeg', art: 'bild', sizeBytes: 12,
    basis: ENV.POSTING_URL,
  });
  assert.equal(direkt.publicUrl, null);
  assert.equal(direkt.medium.pfad, direkt.pfad);
  assert.equal(direkt.medium.art, 'bild');
  assert.equal(direkt.medium.url, undefined);

  const sozial = antwortKoerper({
    modus: 'signiert', bucket: 'social-media', pfad: 'bot/brand-b/2026-12-23/id-reel.mp4',
    name: 'reel.mp4', mimeType: 'video/mp4', art: 'video', sizeBytes: 12,
    basis: ENV.POSTING_URL, signedUploadUrl: 'https://example.test/upload', token: 'sig',
  });
  assert.equal(sozial.publicUrl, publicUrlFuer(ENV.POSTING_URL, 'social-media', sozial.pfad));
  assert.match(sozial.publicUrl, /\/storage\/v1\/object\/public\/social-media\/bot\/brand-b\//);
  assert.equal(sozial.medium.url, sozial.publicUrl);
  assert.equal(sozial.medium.pfad, undefined);
  assert.equal(sozial.path, sozial.pfad);
  assert.equal(sozial.signedUploadUrl, 'https://example.test/upload');
  assert.equal(sozial.token, 'sig');
});

test('anfragePruefen lehnt Traversal, SVG und zu große Direkt-Uploads ab', () => {
  const svg = anfragePruefen({
    bucket: 'posting-medien', marke: 'brand-b', mimeType: 'image/svg+xml', dateiname: 'x.svg',
    inhaltBase64: SVG.toString('base64'),
  });
  assert.equal(svg.ok, false);
  const traversal = anfragePruefen({
    bucket: 'posting-medien', marke: 'brand-b', mimeType: 'image/jpeg', dateiname: 'x.jpg',
    pfad: 'bot/brand-b/../brand-c/x.jpg', inhaltBase64: JPEG.toString('base64'),
  });
  assert.equal(traversal.ok, false);
  const mismatch = anfragePruefen({
    bucket: 'social-media', marke: 'brand-c', mimeType: 'image/jpeg', dateiname: 'x.jpg',
    inhaltBase64: PNG.toString('base64'),
  });
  assert.equal(mismatch.ok, false);
  const ok = anfragePruefen({
    bucket: 'social-media', marke: 'brand-a', mimeType: 'image/jpeg', dateiname: 'x.jpg',
    inhaltBase64: JPEG.toString('base64'),
  });
  assert.equal(ok.ok, true);
  assert.equal(ok.art, 'bild');
});

test('Handler: GET ist 405, fehlendes Geheimnis 503, falscher Token 401', async () => {
  const get = await antwortFuer(req({ method: 'GET', headers: { authorization: 'Bearer ' + TOKEN } }), ENV);
  assert.equal(get.status, 405);
  assert.equal(get.headers.Allow, 'POST');
  const ohne = await antwortFuer(jsonReq({}), {});
  assert.equal(ohne.status, 503);
  const falsch = await antwortFuer(req({
    headers: { authorization: 'Bearer nein', 'content-type': 'application/json' },
    body: { bucket: 'posting-medien' },
  }), ENV);
  assert.equal(falsch.status, 401);
  assert.equal(JSON.stringify(falsch.body).includes(TOKEN), false);
});

test('Handler: JSON-Direktupload schreibt nach Storage und liefert den Medienvertrag', async () => {
  const fetchFn = fetchMock([
    { json: { access_token: 'sitzung' } },
    { status: 200, json: { Key: 'ok' } },
  ]);
  const erg = await antwortFuer(jsonReq({
    bucket: 'posting-medien',
    marke: 'brand-c',
    mimeType: 'image/jpeg',
    dateiname: 'slide.jpg',
    inhaltBase64: JPEG.toString('base64'),
    pfad: 'bot/brand-c/2026-12-23/11111111-2222-3333-4444-555555555555-slide.jpg',
  }), ENV, fetchFn);
  assert.equal(erg.status, 200);
  assert.equal(erg.body.bucket, 'posting-medien');
  assert.equal(erg.body.pfad, 'bot/brand-c/2026-12-23/11111111-2222-3333-4444-555555555555-slide.jpg');
  assert.equal(erg.body.art, 'bild');
  assert.equal(erg.body.mimeType, 'image/jpeg');
  assert.equal(erg.body.publicUrl, null);
  assert.equal(erg.body.medium.pfad, erg.body.pfad);
  assert.match(fetchFn.aufrufe[1].url, /\/storage\/v1\/object\/posting-medien\/bot\/brand-c\//);
  assert.equal(fetchFn.aufrufe[1].init.headers.Authorization, 'Bearer sitzung');
  assert.equal(JSON.stringify(erg.body).includes('geheim'), false);
  assert.equal(JSON.stringify(erg.body).includes(TOKEN), false);
});

test('Handler: signierter Upload für große Videos, Header-Token reicht', async () => {
  const fetchFn = fetchMock([
    { json: { access_token: 'sitzung' } },
    { json: { url: '/object/upload/sign/social-media/bot/brand-b/2026-12-23/reel.mp4?token=abc', token: 'abc' } },
  ]);
  const erg = await antwortFuer(req({
    headers: { 'x-bot-upload-token': TOKEN, 'content-type': 'application/json' },
    body: {
      modus: 'signiert',
      bucket: 'social-media',
      marke: 'brand-b',
      mimeType: 'video/mp4',
      dateiname: 'reel.mp4',
      sizeBytes: 12 * 1024 * 1024,
      pfad: 'bot/brand-b/2026-12-23/aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee-reel.mp4',
    },
  }), ENV, fetchFn);
  assert.equal(erg.status, 200);
  assert.equal(erg.body.modus, 'signiert');
  assert.equal(erg.body.art, 'video');
  assert.equal(erg.body.token, 'abc');
  assert.match(erg.body.signedUploadUrl, /^https:\/\/example\.supabase\.co\/storage\/v1\/object\/upload\/sign\/social-media\//);
  assert.match(erg.body.publicUrl, /\/object\/public\/social-media\/bot\/brand-b\//);
  assert.equal(erg.body.medium.url, erg.body.publicUrl);
  assert.equal(erg.body.medium.pfad, undefined);
});

test('Handler: fremder Bucket, SVG-Bytes und falscher Content-Type scheitern vor Storage', async () => {
  const fetchFn = fetchMock([]);
  const bucket = await antwortFuer(jsonReq({
    bucket: 'content-medien', marke: 'brand-b', mimeType: 'image/jpeg', dateiname: 'x.jpg',
    inhaltBase64: JPEG.toString('base64'),
  }), ENV, fetchFn);
  assert.equal(bucket.status, 400);
  const svg = await antwortFuer(jsonReq({
    bucket: 'posting-medien', marke: 'brand-b', mimeType: 'image/png', dateiname: 'x.png',
    inhaltBase64: SVG.toString('base64'),
  }), ENV, fetchFn);
  assert.equal(svg.status, 400);
  const typ = await antwortFuer(req({
    headers: { authorization: 'Bearer ' + TOKEN, 'content-type': 'text/plain' },
    body: 'nein',
  }), ENV, fetchFn);
  assert.equal(typ.status, 415);
  assert.equal(fetchFn.aufrufe.length, 0);
});

test('Handler: Bestätigung liest Magic Bytes der abgelegten Datei', async () => {
  const fetchFn = fetchMock([
    { json: { access_token: 'sitzung' } },
    { status: 206, headers: { 'content-range': 'bytes 0-63/1200' }, bytes: MP4 },
  ]);
  const erg = await antwortFuer(jsonReq({
    modus: 'bestaetigen',
    bucket: 'social-media',
    mimeType: 'video/mp4',
    dateiname: 'reel.mp4',
    pfad: 'bot/brand-b/2026-12-23/aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee-reel.mp4',
  }), ENV, fetchFn);
  assert.equal(erg.status, 200);
  assert.equal(erg.body.modus, 'bestaetigen');
  assert.equal(erg.body.sizeBytes, 1200);
  assert.equal(erg.body.art, 'video');
  assert.equal(erg.body.medium.pfad, undefined);
  assert.equal(erg.body.medium.url, erg.body.publicUrl);
});

function streamReq({ headers, chunks }) {
  return {
    method: 'POST',
    headers,
    body: null,
    async *[Symbol.asyncIterator]() {
      for (const c of chunks) yield c;
    },
  };
}

test('Handler: Node-Stream liest Rohbytes und lehnt Übergröße mit 413 ab', async () => {
  const fetchFn = fetchMock([
    { json: { access_token: 'sitzung' } },
    { status: 200, json: { Key: 'ok' } },
  ]);
  const ok = await antwortFuer(streamReq({
    headers: {
      authorization: 'Bearer ' + TOKEN,
      'content-type': 'image/jpeg',
      'x-bot-marke': 'brand-c',
      'x-bot-dateiname': 'slide.jpg',
      'x-bot-bucket': 'posting-medien',
    },
    chunks: [JPEG.subarray(0, 6), JPEG.subarray(6)],
  }), ENV, fetchFn);
  assert.equal(ok.status, 200);
  assert.equal(ok.body.bucket, 'posting-medien');
  assert.equal(ok.body.medium.pfad, ok.body.pfad);
  assert.equal(Buffer.isBuffer(fetchFn.aufrufe[1].init.body), true);

  const zuGross = await antwortFuer(streamReq({
    headers: {
      authorization: 'Bearer ' + TOKEN,
      'content-type': 'image/jpeg',
      'x-bot-marke': 'brand-b',
      'x-bot-dateiname': 'slide.jpg',
    },
    chunks: [JPEG, Buffer.alloc(MAX_DIREKT_BYTES)],
  }), ENV, fetchMock([]));
  assert.equal(zuGross.status, 413);
});

test('Handler: x-bot-pfad mit falscher Endung ist 400', async () => {
  const fetchFn = fetchMock([]);
  const erg = await antwortFuer(streamReq({
    headers: {
      authorization: 'Bearer ' + TOKEN,
      'content-type': 'image/jpeg',
      'x-bot-marke': 'brand-b',
      'x-bot-dateiname': 'slide.jpg',
      'x-bot-pfad': 'bot/brand-b/2026-12-23/aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee-slide.png',
    },
    chunks: [JPEG],
  }), ENV, fetchFn);
  assert.equal(erg.status, 400);
  assert.match(erg.body.fehler, /Dateiendung/);
  assert.equal(fetchFn.aufrufe.length, 0);
});

test('Handler: Bestätigung lehnt zu große Datei mit 413 ab und löscht sie', async () => {
  const fetchFn = fetchMock([
    { json: { access_token: 'sitzung' } },
    { status: 206, headers: { 'content-range': 'bytes 0-63/' + String(MAX_BILD_BYTES + 1) }, bytes: PNG },
    { status: 200, json: {} },
  ]);
  const erg = await antwortFuer(jsonReq({
    modus: 'bestaetigen',
    bucket: 'social-media',
    mimeType: 'image/png',
    dateiname: 'slide.png',
    pfad: 'bot/brand-b/2026-12-23/aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee-slide.png',
  }), ENV, fetchFn);
  assert.equal(erg.status, 413);
  assert.equal(fetchFn.aufrufe[2].init.method, 'DELETE');
  assert.match(fetchFn.aufrufe[2].url, /\/storage\/v1\/object\/social-media\/bot\/brand-b\//);
});

test('Handler: Bestätigung lehnt Magic-Bytes-Spoof mit 400 ab und löscht die Datei', async () => {
  const fetchFn = fetchMock([
    { json: { access_token: 'sitzung' } },
    { status: 206, headers: { 'content-range': 'bytes 0-63/1200' }, bytes: SVG },
    { status: 200, json: {} },
  ]);
  const erg = await antwortFuer(jsonReq({
    modus: 'bestaetigen',
    bucket: 'social-media',
    mimeType: 'image/png',
    dateiname: 'slide.png',
    pfad: 'bot/brand-c/2026-12-23/aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee-slide.png',
  }), ENV, fetchFn);
  assert.equal(erg.status, 400);
  assert.equal(fetchFn.aufrufe[2].init.method, 'DELETE');
  assert.match(fetchFn.aufrufe[2].url, /\/storage\/v1\/object\/social-media\/bot\/brand-c\//);
});

test('Handler: 405 setzt Allow POST, 409 bei doppeltem Pfad, kurzer Token ist 503', async () => {
  const kopf = {};
  const res = {
    setHeader(k, v) { kopf[k] = v; },
    status(s) { this.code = s; return this; },
    json(b) { this.body = b; return this; },
  };
  jsonAntwort(res, 405, { fehler: 'nur POST' }, { Allow: 'POST' });
  assert.equal(res.code, 405);
  assert.equal(kopf.Allow, 'POST');

  const fetchFn = fetchMock([
    { json: { access_token: 'sitzung' } },
    { status: 409, text: 'The resource already exists' },
  ]);
  const doppelt = await antwortFuer(jsonReq({
    bucket: 'posting-medien',
    marke: 'brand-a',
    mimeType: 'image/jpeg',
    dateiname: 'slide.jpg',
    inhaltBase64: JPEG.toString('base64'),
    pfad: 'bot/brand-a/2026-12-23/aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee-slide.jpg',
  }), ENV, fetchFn);
  assert.equal(doppelt.status, 409);

  const kurz = await antwortFuer(jsonReq({}), { ...ENV, BOT_MEDIA_UPLOAD_TOKEN: 'zu-kurz-fuer-ein-token' });
  assert.equal(kurz.status, 503);
  assert.equal(envStand({ ...ENV, BOT_MEDIA_UPLOAD_TOKEN: '1234567890123456789012345678901' }).bereit, false);
  assert.equal(envStand(ENV).bereit, true);
});
