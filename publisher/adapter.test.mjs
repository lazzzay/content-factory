import test from 'node:test';
import assert from 'node:assert/strict';
import { adapterFuer, bekannteCodes } from './adapter.mjs';
import { parseZugangJson } from './zugang.mjs';
import { waehle } from './logik.mjs';

function antwort(status, json, headers = {}) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: (name) => headers[name.toLowerCase()] || null },
    json: async () => json,
    text: async () => JSON.stringify(json),
    arrayBuffer: async () => new ArrayBuffer(0),
  };
}

test('Instagram Reels pollen v23.0 bis FINISHED und veröffentlichen erst danach', async () => {
  const ig = adapterFuer('instagram');
  const aufrufe = [];
  let stand = 0;
  const erg = await ig.veroeffentlichen(
    {
      text: 'Reel-Text',
      medien: [{ art: 'video', url: 'https://cdn.example.test/reel.mp4' }],
    },
    { token: 'ig-token-test', ig_user_id: '17841400000000000' },
    {
      warte: async () => {},
      sende: async (url, init) => {
        aufrufe.push({ url: String(url), method: (init && init.method) || 'GET' });
        if (String(url).endsWith('/media')) return antwort(200, { id: 'cont_1' });
        if (String(url).includes('/cont_1?fields=status_code,status')) {
          stand += 1;
          return antwort(200, { status_code: stand === 1 ? 'IN_PROGRESS' : 'FINISHED' });
        }
        if (String(url).endsWith('/media_publish')) return antwort(200, { id: 'media_9' });
        throw new Error('unerwartet ' + url);
      },
    },
  );
  assert.equal(erg.ok, true);
  assert.equal(erg.extern_id, 'media_9');
  assert.equal(aufrufe.every((a) => a.url.includes('/v23.0/')), true);
  assert.equal(aufrufe.some((a) => a.url.includes('/v21.0/')), false);
  assert.equal(aufrufe.filter((a) => a.url.includes('status_code')).length, 2);
  const publishAt = aufrufe.findIndex((a) => a.url.endsWith('/media_publish'));
  const lastPoll = aufrufe.map((a) => a.url.includes('status_code')).lastIndexOf(true);
  assert.ok(publishAt > lastPoll);
});

test('Instagram Reels brechen bei ERROR ab und rufen media_publish nicht auf', async () => {
  const ig = adapterFuer('instagram');
  const aufrufe = [];
  const erg = await ig.veroeffentlichen(
    {
      text: 'Reel-Text',
      medien: [{ art: 'video', url: 'https://cdn.example.test/reel.mp4' }],
    },
    { token: 'ig-token-test', ig_user_id: '17841400000000000' },
    {
      warte: async () => {},
      sende: async (url) => {
        aufrufe.push(String(url));
        if (String(url).endsWith('/media')) return antwort(200, { id: 'cont_err' });
        if (String(url).includes('status_code')) return antwort(200, { status_code: 'ERROR', status: 'Verarbeitung fehlgeschlagen' });
        throw new Error('publish darf nicht kommen: ' + url);
      },
    },
  );
  assert.equal(erg.ok, false);
  assert.match(erg.grund, /ERROR/);
  assert.equal(aufrufe.some((u) => u.endsWith('/media_publish')), false);
});

function igZugang() {
  return { token: 'ig-token-test', ig_user_id: '17841400000000000' };
}

function igIo(handler) {
  return { warte: async () => {}, sende: handler };
}

test('Instagram Einzelbild bleibt ein Bild-Container ohne Karussell', async () => {
  const ig = adapterFuer('instagram');
  const bodies = [];
  const erg = await ig.veroeffentlichen(
    { text: 'Ein Bild', medien: [{ art: 'bild', url: 'https://cdn.example.test/solo.jpg' }] },
    igZugang(),
    igIo(async (url, init) => {
      if (init && init.body) bodies.push(JSON.parse(init.body));
      if (String(url).endsWith('/media')) return antwort(200, { id: 'cont_solo' });
      if (String(url).includes('status_code')) return antwort(200, { status_code: 'FINISHED' });
      if (String(url).endsWith('/media_publish')) return antwort(200, { id: 'media_solo' });
      throw new Error('unerwartet ' + url);
    }),
  );
  assert.equal(erg.ok, true);
  assert.equal(erg.extern_id, 'media_solo');
  assert.equal(bodies.length, 2);
  assert.deepEqual(bodies[0], { image_url: 'https://cdn.example.test/solo.jpg', caption: 'Ein Bild' });
  assert.equal(bodies[0].is_carousel_item, undefined);
  assert.equal(bodies[0].media_type, undefined);
  assert.deepEqual(bodies[1], { creation_id: 'cont_solo' });
});

test('Instagram Reel bleibt REELS und nimmt die Video-Adresse', async () => {
  const ig = adapterFuer('instagram');
  let anlage = null;
  const erg = await ig.veroeffentlichen(
    {
      text: 'Reel-Text',
      medien: [
        { art: 'video', url: 'https://cdn.example.test/reel.mp4' },
        { art: 'bild', url: 'https://cdn.example.test/cover.jpg' },
      ],
    },
    igZugang(),
    igIo(async (url, init) => {
      if (String(url).endsWith('/media')) {
        anlage = JSON.parse(init.body);
        return antwort(200, { id: 'cont_reel' });
      }
      if (String(url).includes('status_code')) return antwort(200, { status_code: 'FINISHED' });
      if (String(url).endsWith('/media_publish')) return antwort(200, { id: 'media_reel' });
      throw new Error('unerwartet ' + url);
    }),
  );
  assert.equal(erg.ok, true);
  assert.deepEqual(anlage, {
    media_type: 'REELS',
    video_url: 'https://cdn.example.test/reel.mp4',
    caption: 'Reel-Text',
  });
  assert.equal(Object.prototype.hasOwnProperty.call(anlage, 'trial_params'), false);
});

function igReelBeitrag(zusatz) {
  return {
    text: 'Trial-Text',
    medien: [{ art: 'video', url: 'https://cdn.example.test/trial.mp4' }],
    zusatz,
  };
}

async function igAnlageSenden(beitrag) {
  const ig = adapterFuer('instagram');
  let anlage = null;
  const erg = await ig.veroeffentlichen(
    beitrag,
    igZugang(),
    igIo(async (url, init) => {
      if (String(url).endsWith('/media')) {
        anlage = JSON.parse(init.body);
        return antwort(200, { id: 'cont_trial' });
      }
      if (String(url).includes('status_code')) return antwort(200, { status_code: 'FINISHED' });
      if (String(url).endsWith('/media_publish')) return antwort(200, { id: 'media_trial' });
      throw new Error('unerwartet ' + url);
    }),
  );
  return { erg, anlage };
}

test('Instagram Trial Reel mit trial_reel sendet MANUAL', async () => {
  const { erg, anlage } = await igAnlageSenden(igReelBeitrag({ trial_reel: true }));
  assert.equal(erg.ok, true);
  assert.deepEqual(anlage, {
    media_type: 'REELS',
    video_url: 'https://cdn.example.test/trial.mp4',
    caption: 'Trial-Text',
    trial_params: { graduation_strategy: 'MANUAL' },
  });
});

test('Instagram Trial Reel mit SS_PERFORMANCE sendet die Strategie', async () => {
  const { erg, anlage } = await igAnlageSenden(igReelBeitrag({
    trial_reel: true,
    trial_graduation_strategy: 'SS_PERFORMANCE',
  }));
  assert.equal(erg.ok, true);
  assert.deepEqual(anlage.trial_params, { graduation_strategy: 'SS_PERFORMANCE' });
  assert.equal(anlage.media_type, 'REELS');
});

test('Instagram Trial Reel normalisiert graduation_strategy aus trial_params', async () => {
  const { erg, anlage } = await igAnlageSenden(igReelBeitrag({
    trial_params: { graduation_strategy: 'manual' },
  }));
  assert.equal(erg.ok, true);
  assert.deepEqual(anlage.trial_params, { graduation_strategy: 'MANUAL' });
});

test('Instagram Trial Reel lehnt ungültige graduation_strategy in pruefe ab', () => {
  const ig = adapterFuer('instagram');
  const erg = ig.pruefe(igReelBeitrag({
    trial_reel: true,
    trial_graduation_strategy: 'AUTO',
  }));
  assert.equal(erg.ok, false);
  assert.equal(erg.grund, 'Instagram Trial Reels erlauben als graduation_strategy nur MANUAL oder SS_PERFORMANCE.');
  const objekt = ig.pruefe(igReelBeitrag({ trial_params: 'MANUAL' }));
  assert.equal(objekt.ok, false);
  assert.equal(objekt.grund, 'Instagram Trial Reels erlauben als graduation_strategy nur MANUAL oder SS_PERFORMANCE.');
});

test('Instagram Trial Reel lehnt widersprüchliche Angaben ab', () => {
  const ig = adapterFuer('instagram');
  const erg = ig.pruefe(igReelBeitrag({
    trial_reel: false,
    trial_params: { graduation_strategy: 'MANUAL' },
  }));
  assert.equal(erg.ok, false);
  assert.equal(erg.grund, 'Widersprüchliche Trial-Reel-Angaben.');
  const aus = ig.pruefe(igReelBeitrag({ trial_reel: false }));
  assert.equal(aus.ok, true);
});

test('Instagram Trial Reel lehnt Bild und Karussell in pruefe ab', () => {
  const ig = adapterFuer('instagram');
  const bild = ig.pruefe({
    text: 'Bild',
    medien: [{ art: 'bild', url: 'https://cdn.example.test/solo.jpg' }],
    zusatz: { trial_reel: true },
  });
  assert.equal(bild.ok, false);
  assert.equal(bild.grund, 'Instagram Trial Reels funktionieren nur mit einem einzelnen Video (media_type=REELS).');
  const karussell = ig.pruefe({
    text: 'Zwei',
    medien: [
      { art: 'bild', url: 'https://cdn.example.test/1.jpg' },
      { art: 'bild', url: 'https://cdn.example.test/2.jpg' },
    ],
    zusatz: { trial_params: { graduation_strategy: 'MANUAL' } },
  });
  assert.equal(karussell.ok, false);
  assert.equal(karussell.grund, 'Instagram Trial Reels funktionieren nur mit einem einzelnen Video (media_type=REELS).');
});

test('Instagram normales Reel ohne Trial-Felder sendet kein trial_params', async () => {
  const { erg, anlage } = await igAnlageSenden(igReelBeitrag({}));
  assert.equal(erg.ok, true);
  assert.deepEqual(anlage, {
    media_type: 'REELS',
    video_url: 'https://cdn.example.test/trial.mp4',
    caption: 'Trial-Text',
  });
  const ohne = await igAnlageSenden({
    text: 'Trial-Text',
    medien: [{ art: 'video', url: 'https://cdn.example.test/trial.mp4' }],
  });
  assert.equal(ohne.erg.ok, true);
  assert.equal(Object.prototype.hasOwnProperty.call(ohne.anlage, 'trial_params'), false);
});

test('Instagram Karussell mit 6 Bildern legt Kinder in Reihenfolge an und veröffentlicht den Parent', async () => {
  const ig = adapterFuer('instagram');
  const urls = [1, 2, 3, 4, 5, 6].map((n) => 'https://cdn.example.test/slide-' + n + '.jpg');
  const kinder = [];
  const polls = [];
  let parentBody = null;
  let publishBody = null;
  const erg = await ig.veroeffentlichen(
    {
      text: 'Sechs Folien',
      format: 'Karussell',
      medien: urls.map((url) => ({ art: 'link', url, name: url })),
    },
    igZugang(),
    igIo(async (url, init) => {
      const ziel = String(url);
      if (ziel.endsWith('/media') && init && init.method === 'POST') {
        const body = JSON.parse(init.body);
        if (body.is_carousel_item) {
          kinder.push(body);
          return antwort(200, { id: 'child_' + kinder.length });
        }
        parentBody = body;
        return antwort(200, { id: 'parent_1' });
      }
      if (ziel.includes('status_code')) {
        polls.push(ziel);
        return antwort(200, { status_code: 'FINISHED' });
      }
      if (ziel.endsWith('/media_publish')) {
        publishBody = JSON.parse(init.body);
        return antwort(200, { id: 'media_karussell' });
      }
      throw new Error('unerwartet ' + url);
    }),
  );
  assert.equal(erg.ok, true);
  assert.equal(erg.extern_id, 'media_karussell');
  assert.equal(kinder.length, 6);
  kinder.forEach((body, i) => {
    assert.deepEqual(body, { image_url: urls[i], is_carousel_item: true });
  });
  assert.deepEqual(parentBody, {
    media_type: 'CAROUSEL',
    children: 'child_1,child_2,child_3,child_4,child_5,child_6',
    caption: 'Sechs Folien',
  });
  assert.deepEqual(publishBody, { creation_id: 'parent_1' });
  assert.equal(polls.length, 7);
  assert.equal(polls[6].includes('/parent_1?'), true);
});

test('Instagram Karussell nimmt öffentliche Supabase-Storage-Adressen', async () => {
  const ig = adapterFuer('instagram');
  const a = 'https://example.supabase.co/storage/v1/object/public/social-media/a.jpg';
  const b = 'https://example.supabase.co/storage/v1/object/public/social-media/b.jpg';
  assert.equal(ig.pruefe({ text: 'Zwei', medien: [{ art: 'bild', url: a }, { art: 'bild', url: b }] }).ok, true);
  const gesehen = [];
  const erg = await ig.veroeffentlichen(
    { text: 'Zwei', medien: [{ art: 'bild', url: a }, { art: 'bild', url: b }] },
    igZugang(),
    igIo(async (url, init) => {
      if (String(url).endsWith('/media')) {
        const body = JSON.parse(init.body);
        if (body.image_url) gesehen.push(body.image_url);
        return antwort(200, { id: body.is_carousel_item ? 'c' + gesehen.length : 'p' });
      }
      if (String(url).includes('status_code')) return antwort(200, { status_code: 'FINISHED' });
      return antwort(200, { id: 'ok' });
    }),
  );
  assert.equal(erg.ok, true);
  assert.deepEqual(gesehen, [a, b]);
});

test('Instagram Karussell bricht bei Kind-Fehler ab und postet nicht nur Folie 1', async () => {
  const ig = adapterFuer('instagram');
  const aufrufe = [];
  const erg = await ig.veroeffentlichen(
    {
      text: 'Kaputt',
      medien: [
        { art: 'bild', url: 'https://cdn.example.test/1.jpg' },
        { art: 'bild', url: 'https://cdn.example.test/2.jpg' },
        { art: 'bild', url: 'https://cdn.example.test/3.jpg' },
      ],
    },
    igZugang(),
    igIo(async (url, init) => {
      aufrufe.push(String(url));
      if (String(url).endsWith('/media')) {
        const body = JSON.parse(init.body);
        if (body.image_url === 'https://cdn.example.test/2.jpg') {
          return antwort(400, { error: { message: 'Invalid image url' } });
        }
        return antwort(200, { id: 'child_ok' });
      }
      if (String(url).includes('status_code')) return antwort(200, { status_code: 'FINISHED' });
      throw new Error('publish darf nicht kommen: ' + url);
    }),
  );
  assert.equal(erg.ok, false);
  assert.match(erg.grund, /Bild 2/);
  assert.match(erg.grund, /Invalid image url/);
  assert.equal(aufrufe.some((u) => u.endsWith('/media_publish')), false);
  assert.equal(aufrufe.filter((u) => u.endsWith('/media')).length, 2);
});

test('Instagram Karussell lehnt private Blob-Adressen und mehr als 10 Bilder ab', () => {
  const ig = adapterFuer('instagram');
  const privat = ig.pruefe({
    text: 'Privat',
    medien: [
      { art: 'bild', url: 'https://cdn.example.test/1.jpg' },
      { art: 'bild', url: 'https://store123.private.blob.vercel-storage.com/folie-2.jpg' },
    ],
  });
  assert.equal(privat.ok, false);
  assert.match(privat.grund, /Bild 2/);
  assert.match(privat.grund, /403/);
  assert.match(privat.grund, /Öffentliche https-Adresse/);

  const signiert = ig.pruefe({
    text: 'Signiert',
    medien: [
      { art: 'link', url: 'https://cdn.example.test/1.jpg' },
      { art: 'link', url: 'https://example.supabase.co/storage/v1/object/sign/posting-medien/x.jpg?token=abc' },
    ],
  });
  assert.equal(signiert.ok, false);
  assert.match(signiert.grund, /Bild 2/);

  const zuViel = ig.pruefe({
    text: 'Elf',
    medien: Array.from({ length: 11 }, (_, i) => ({ art: 'bild', url: 'https://cdn.example.test/' + i + '.jpg' })),
  });
  assert.equal(zuViel.ok, false);
  assert.match(zuViel.grund, /höchstens 10/);
});

test('Instagram nennt die Graph-Fehlermeldung ohne den Token', async () => {
  const ig = adapterFuer('instagram');
  const erg = await ig.veroeffentlichen(
    { text: 'Bild', medien: [{ art: 'bild', url: 'https://cdn.example.test/a.jpg' }] },
    { token: 'ig-token-geheim', ig_user_id: '17841400000000000' },
    {
      warte: async () => {},
      sende: async () => antwort(400, { error: { message: 'Invalid image url' } }),
    },
  );
  assert.equal(erg.ok, false);
  assert.match(erg.grund, /Invalid image url/);
  assert.equal(erg.grund.includes('ig-token-geheim'), false);
});

const YT_REFRESH = '1//refresh-geheim-wert-aaaa';
const YT_CLIENT = 'client-id.apps.googleusercontent.com';
const YT_SECRET = 'client-secret-wert-bbbb';
const YT_ALT = 'yt-alt-token-cccc';
const YT_ACCESS = 'ya29.frisch-token-test-dddd';

function youtubeBeitrag() {
  return {
    titel: 'Kurz',
    text: 'Beschreibung',
    medien: [{ art: 'video', pfad: 'brand-b/clip.mp4', name: 'clip.mp4' }],
  };
}

function youtubeIo(sende) {
  return {
    ladeMedium: async () => ({ bytes: new Uint8Array([1, 2, 3]), typ: 'video/mp4', name: 'clip.mp4' }),
    sende,
  };
}

test('YouTube ist bereit mit Token oder mit Refresh-Daten', () => {
  const yt = adapterFuer('youtube');
  const oauth = { refresh_token: YT_REFRESH, client_id: YT_CLIENT, client_secret: YT_SECRET };
  assert.equal(yt.bereit({ token: 'yt-statisch' }), true);
  assert.equal(yt.bereit(oauth), true);
  assert.equal(yt.bereit({ ...oauth, token: YT_ALT }), true);
  assert.equal(yt.bereit({ refresh_token: YT_REFRESH, client_id: YT_CLIENT }), false);
  assert.equal(yt.bereit({ refresh_token: YT_REFRESH, client_secret: YT_SECRET }), false);
  assert.equal(yt.bereit({ client_id: YT_CLIENT, client_secret: YT_SECRET }), false);
  assert.equal(yt.bereit({ refresh_token: '   ', client_id: '  ', client_secret: '' }), false);
  assert.equal(yt.bereit({}), false);
  assert.equal(yt.bereit(null), false);

  const gelesen = parseZugangJson(JSON.stringify({
    kanaele: { 'brand-b|youtube|brand-b': { ...oauth, token: YT_ALT, unbekannt: 'weg' } },
  }));
  assert.equal(gelesen.fehler, '');
  const kanal = gelesen.kanaele['brand-b|youtube|brand-b'];
  assert.equal(kanal.refresh_token, YT_REFRESH);
  assert.equal(kanal.client_id, YT_CLIENT);
  assert.equal(kanal.client_secret, YT_SECRET);
  assert.equal(kanal.token, YT_ALT);
  assert.equal(kanal.unbekannt, undefined);
  assert.equal(yt.bereit(kanal), true);
  assert.equal(gelesen.geheimnisse.includes(YT_REFRESH), true);
  assert.equal(gelesen.geheimnisse.includes(YT_SECRET), true);
  assert.equal(gelesen.geheimnisse.includes(YT_ALT), true);
  assert.equal(gelesen.geheimnisse.includes(YT_CLIENT), false);

  const plan = waehle([{
    id: 31,
    status: 'freigegeben',
    freigabe: 'freigegeben',
    geplant_fuer: '2026-12-14T11:00:00.000Z',
    plattform_code: 'youtube',
    titel: 'Kurz',
    text: 'Beschreibung',
    medien: [{ art: 'video', pfad: 'brand-b/clip.mp4' }],
    zusatz: {},
    ergebnis: '',
    posting_kanaele: {
      schluessel: 'brand-b|youtube|brand-b',
      anschluss: 'bereit',
      automatisch: true,
      bestaetigt: true,
      veroeffentlichung: 'official_api',
      aktiv: true,
    },
  }], {
    zugang: { kanaele: { 'brand-b|youtube|brand-b': oauth } },
    jetzt: new Date('2026-12-14T12:00:00.000Z'),
  });
  assert.deepEqual(plan.senden.map((p) => p.id), [31]);
});

test('YouTube tauscht den Refresh-Token und lädt mit dem frischen Access-Token hoch', async () => {
  const yt = adapterFuer('youtube');
  const aufrufe = [];
  const erg = await yt.veroeffentlichen(
    youtubeBeitrag(),
    { refresh_token: YT_REFRESH, client_id: YT_CLIENT, client_secret: YT_SECRET, token: YT_ALT },
    youtubeIo(async (url, init) => {
      aufrufe.push({ url: String(url), init });
      if (String(url) === 'https://oauth2.googleapis.com/token') {
        return antwort(200, { access_token: YT_ACCESS, token_type: 'Bearer', expires_in: 3599 });
      }
      if (String(url).includes('/upload/youtube/')) return antwort(200, {}, { location: 'https://upload.example.test/resume' });
      return antwort(200, { id: 'video456' });
    }),
  );
  assert.equal(erg.ok, true);
  assert.equal(erg.extern_id, 'video456');
  assert.equal(aufrufe[0].url, 'https://oauth2.googleapis.com/token');
  assert.equal(aufrufe[0].init.method, 'POST');
  assert.equal(aufrufe[0].init.headers['Content-Type'], 'application/x-www-form-urlencoded');
  assert.equal(aufrufe[0].init.headers.Authorization, undefined);
  const form = new URLSearchParams(aufrufe[0].init.body);
  assert.equal(form.get('grant_type'), 'refresh_token');
  assert.equal(form.get('refresh_token'), YT_REFRESH);
  assert.equal(form.get('client_id'), YT_CLIENT);
  assert.equal(form.get('client_secret'), YT_SECRET);
  assert.equal(aufrufe[1].init.headers.Authorization, 'Bearer ' + YT_ACCESS);
  assert.equal(aufrufe[2].init.headers.Authorization, 'Bearer ' + YT_ACCESS);
  assert.equal(JSON.stringify(aufrufe[1].init.headers).includes(YT_ALT), false);
  assert.equal(JSON.stringify(aufrufe[2].init.headers).includes(YT_ALT), false);
});

test('YouTube mit statischem Token ruft den Google-Token-Endpoint nicht auf', async () => {
  const yt = adapterFuer('youtube');
  const urls = [];
  const erg = await yt.veroeffentlichen(
    youtubeBeitrag(),
    { token: 'yt-token-test' },
    youtubeIo(async (url, init) => {
      urls.push(String(url));
      if (urls.length === 1) return antwort(200, {}, { location: 'https://upload.example.test/resume' });
      assert.equal(init.headers.Authorization, 'Bearer yt-token-test');
      return antwort(200, { id: 'video123' });
    }),
  );
  assert.equal(erg.extern_id, 'video123');
  assert.equal(urls.some((u) => u.includes('oauth2.googleapis.com')), false);
});

test('YouTube-Refresh-Fehler nennt keine Geheimnisse und lädt nicht hoch', async () => {
  const yt = adapterFuer('youtube');
  const oauth = { refresh_token: YT_REFRESH, client_id: YT_CLIENT, client_secret: YT_SECRET, token: YT_ALT };
  const urls = [];
  const erg = await yt.veroeffentlichen(
    youtubeBeitrag(),
    oauth,
    youtubeIo(async (url) => {
      urls.push(String(url));
      return antwort(400, {
        error: { message: 'invalid_grant ' + YT_REFRESH + ' ' + YT_SECRET + ' ' + YT_CLIENT + ' ' + YT_ACCESS + ' ' + YT_ALT },
      });
    }),
  );
  assert.equal(erg.ok, false);
  assert.match(erg.grund, /HTTP 400/);
  assert.match(erg.grund, /invalid_grant/);
  for (const geheim of [YT_REFRESH, YT_SECRET, YT_CLIENT, YT_ACCESS, YT_ALT, encodeURIComponent(YT_REFRESH)]) {
    assert.equal(erg.grund.includes(geheim), false, geheim);
  }
  assert.equal(urls.some((u) => u.includes('youtube/v3')), false);
  assert.equal(urls.length, 1);

  const leer = [];
  const ohneToken = await yt.veroeffentlichen(
    youtubeBeitrag(),
    oauth,
    youtubeIo(async (url) => {
      leer.push(String(url));
      return antwort(200, { token_type: 'Bearer', expires_in: 0 });
    }),
  );
  assert.equal(ohneToken.ok, false);
  assert.match(ohneToken.grund, /YouTube-Anmeldung/);
  for (const geheim of [YT_REFRESH, YT_SECRET, YT_CLIENT, YT_ALT]) {
    assert.equal(ohneToken.grund.includes(geheim), false, geheim);
  }
  assert.equal(leer.some((u) => u.includes('youtube/v3')), false);

  const geworfen = await yt.veroeffentlichen(
    youtubeBeitrag(),
    oauth,
    youtubeIo(async () => {
      throw new Error('netz ' + YT_REFRESH + ' ' + YT_SECRET);
    }),
  );
  assert.equal(geworfen.ok, false);
  assert.equal(geworfen.grund.includes(YT_REFRESH), false);
  assert.equal(geworfen.grund.includes(YT_SECRET), false);
  assert.match(geworfen.grund, /YouTube-Anmeldung/);
});

const BUF_TOKEN = 'buf-public-token-geheim';
const BUF_KANAL = '64f0c0ffee0123456789abcd';
const BUF_ORG = 'org_buffer_1';
const BUF_ASSET = '68a1f2c3d4e5f60718293a4b';

function bufferBeitrag(extra = {}) {
  return {
    titel: 'Clip-Titel',
    text: 'Heute am See.',
    medien: [{ art: 'video', url: 'https://cdn.example.test/v.mp4', name: 'v.mp4' }],
    ...extra,
  };
}

function bufferIo(handler) {
  return {
    warte: async () => {},
    sende: handler,
  };
}

function gqlBody(init) {
  return JSON.parse((init && init.body) || '{}');
}

test('TikTok über Buffer lädt das Video und sendet createPost per GraphQL', async () => {
  const tt = adapterFuer('tiktok');
  const aufrufe = [];
  const erg = await tt.veroeffentlichen(
    bufferBeitrag(),
    { buffer_profile_id: BUF_KANAL, buffer_token: BUF_TOKEN },
    bufferIo(async (url, init) => {
      aufrufe.push({ url: String(url), init });
      if (String(url) === 'https://api.buffer.com') {
        const body = gqlBody(init);
        if (String(body.query).includes('BufferKanal')) {
          return antwort(200, { data: { channel: { id: BUF_KANAL, organizationId: BUF_ORG, service: 'tiktok' } } });
        }
        if (String(body.query).includes('CreatePost')) {
          return antwort(200, { data: { createPost: { __typename: 'PostActionSuccess', post: { id: 'post_buf_1', status: 'sent' } } } });
        }
      }
      if (String(url) === 'https://uploads.buffer.com/uploads/url') {
        return antwort(200, { id: BUF_ASSET, status: 'ready', type: 'video' });
      }
      throw new Error('unerwartet ' + url);
    }),
  );
  assert.equal(erg.ok, true);
  assert.equal(erg.extern_id, 'post_buf_1');
  assert.equal(aufrufe.some((a) => a.url.includes('bufferapp.com')), false);
  assert.equal(aufrufe.every((a) => a.init.headers.Authorization === 'Bearer ' + BUF_TOKEN), true);

  const kanal = aufrufe.find((a) => String(gqlBody(a.init).query || '').includes('BufferKanal'));
  assert.equal(kanal.url, 'https://api.buffer.com');
  assert.equal(gqlBody(kanal.init).variables.input.id, BUF_KANAL);

  const upload = aufrufe.find((a) => a.url.endsWith('/uploads/url'));
  assert.equal(upload.init.method, 'POST');
  assert.equal(upload.init.headers.Prefer, 'wait=30');
  assert.deepEqual(JSON.parse(upload.init.body), {
    url: 'https://cdn.example.test/v.mp4',
    metadata: { name: 'v.mp4', organizationId: BUF_ORG },
  });

  const create = aufrufe.find((a) => String(gqlBody(a.init).query || '').includes('CreatePost'));
  const input = gqlBody(create.init).variables.input;
  assert.equal(input.channelId, BUF_KANAL);
  assert.equal(input.schedulingType, 'automatic');
  assert.equal(input.mode, 'shareNow');
  assert.equal(input.dueAt, undefined);
  assert.equal(input.text, 'Heute am See.');
  assert.deepEqual(input.assets, [{ video: { id: BUF_ASSET } }]);
  assert.equal(input.metadata.tiktok.title, 'Clip-Titel');
  assert.match(gqlBody(create.init).query, /PostActionSuccess/);
  assert.match(gqlBody(create.init).query, /MutationError/);
});

test('Buffer plant mit customScheduled und dueAt, wenn der Termin noch voraus liegt', async () => {
  const tt = adapterFuer('tiktok');
  let input = null;
  const erg = await tt.veroeffentlichen(
    bufferBeitrag({ geplant_fuer: '2099-12-25T17:00:00.000Z' }),
    { buffer_profile_id: BUF_KANAL, buffer_token: BUF_TOKEN },
    bufferIo(async (url, init) => {
      if (String(url) === 'https://api.buffer.com') {
        const body = gqlBody(init);
        if (String(body.query).includes('BufferKanal')) {
          return antwort(200, { data: { channel: { id: BUF_KANAL, organizationId: BUF_ORG } } });
        }
        input = body.variables.input;
        return antwort(200, { data: { createPost: { __typename: 'PostActionSuccess', post: { id: 'post_plan' } } } });
      }
      return antwort(200, { id: BUF_ASSET, status: 'ready' });
    }),
  );
  assert.equal(erg.extern_id, 'post_plan');
  assert.equal(input.mode, 'customScheduled');
  assert.equal(input.schedulingType, 'automatic');
  assert.equal(input.dueAt, '2099-12-25T17:00:00.000Z');
});

test('Buffer wartet auf ein Asset in processing und meldet MutationError ohne Token', async () => {
  const tt = adapterFuer('tiktok');
  let polls = 0;
  const wartend = await tt.veroeffentlichen(
    bufferBeitrag(),
    { buffer_profile_id: BUF_KANAL, buffer_token: BUF_TOKEN },
    bufferIo(async (url, init) => {
      if (String(url).endsWith('/uploads/url')) return antwort(202, { id: BUF_ASSET, status: 'processing' });
      const body = gqlBody(init);
      if (String(body.query).includes('BufferKanal')) {
        return antwort(200, { data: { channel: { organizationId: BUF_ORG } } });
      }
      if (String(body.query).includes('BufferAssets')) {
        polls += 1;
        return antwort(200, { data: { assets: { edges: [{ node: { id: BUF_ASSET, status: polls === 1 ? 'processing' : 'ready', type: 'video' } }] } } });
      }
      return antwort(200, { data: { createPost: { __typename: 'PostActionSuccess', post: { id: 'post_wait' } } } });
    }),
  );
  assert.equal(wartend.ok, true);
  assert.equal(wartend.extern_id, 'post_wait');
  assert.equal(polls, 2);

  const fehler = await tt.veroeffentlichen(
    bufferBeitrag(),
    { buffer_profile_id: BUF_KANAL, buffer_token: BUF_TOKEN },
    bufferIo(async (url, init) => {
      if (String(url).endsWith('/uploads/url')) return antwort(200, { id: BUF_ASSET, status: 'ready' });
      const body = gqlBody(init);
      if (String(body.query).includes('BufferKanal')) {
        return antwort(200, { data: { channel: { organizationId: BUF_ORG } } });
      }
      return antwort(200, { data: { createPost: { __typename: 'InvalidInputError', message: 'Asset fehlt ' + BUF_TOKEN } } });
    }),
  );
  assert.equal(fehler.ok, false);
  assert.match(fehler.grund, /Asset fehlt/);
  assert.equal(fehler.grund.includes(BUF_TOKEN), false);

  const unauth = await tt.veroeffentlichen(
    bufferBeitrag(),
    { buffer_profile_id: BUF_KANAL, buffer_token: BUF_TOKEN },
    bufferIo(async () => antwort(401, { error: 'Public API tokens are not accepted ' + BUF_TOKEN })),
  );
  assert.equal(unauth.ok, false);
  assert.match(unauth.grund, /HTTP 401/);
  assert.equal(unauth.grund.includes(BUF_TOKEN), false);
});

const X_REFRESH = 'x-refresh-geheim-wert-aaaa';
const X_REFRESH_NEU = 'x-refresh-neu-wert-bbbb';
const X_CLIENT = 'x-client-id-cccc';
const X_SECRET = 'x-client-secret-dddd';
const X_ALT = 'x-alt-token-eeee';
const X_ACCESS = 'x-frisch-token-ffff';

test('X ist bereit mit Token oder mit Refresh-Daten, statisches Token bleibt gültig', () => {
  const x = adapterFuer('x');
  assert.equal(x.bereit({ token: 'x-token-test' }), true);
  assert.equal(x.bereit({ refresh_token: X_REFRESH, client_id: X_CLIENT }), true);
  assert.equal(x.bereit({ refresh_token: X_REFRESH, client_id: X_CLIENT, client_secret: X_SECRET }), true);
  assert.equal(x.bereit({ refresh_token: X_REFRESH }), false);
  assert.equal(x.bereit({}), false);
});

test('X mit statischem Token ruft den Token-Endpoint nicht auf', async () => {
  const x = adapterFuer('x');
  const urls = [];
  const erg = await x.veroeffentlichen(
    { text: 'Nur Text', medien: [] },
    { token: 'x-token-test' },
    {
      sende: async (url, init) => {
        urls.push(String(url));
        assert.equal(init.headers.Authorization, 'Bearer x-token-test');
        return antwort(200, { data: { id: 't-statisch' } });
      },
    },
  );
  assert.equal(erg.ok, true);
  assert.equal(erg.extern_id, 't-statisch');
  assert.equal(urls.some((u) => u.includes('/oauth2/token')), false);
});

test('X tauscht den Refresh-Token per Basic Auth und speichert den rotierenden Refresh-Token', async () => {
  const x = adapterFuer('x');
  const aufrufe = [];
  const gespeichert = [];
  const zugang = {
    refresh_token: X_REFRESH,
    client_id: X_CLIENT,
    client_secret: X_SECRET,
    token: X_ALT,
  };
  const erg = await x.veroeffentlichen(
    { text: 'Hallo X', medien: [], schluessel: 'brand-a|x|brand-a' },
    zugang,
    {
      speichereKanalZugang: async (schluessel, felder) => {
        gespeichert.push({ schluessel, felder });
        return { ok: true, ziel: 'datei' };
      },
      sende: async (url, init) => {
        aufrufe.push({ url: String(url), init });
        if (String(url) === 'https://api.x.com/2/oauth2/token') {
          return antwort(200, {
            access_token: X_ACCESS,
            refresh_token: X_REFRESH_NEU,
            token_type: 'bearer',
            expires_in: 7200,
          });
        }
        return antwort(200, { data: { id: 't-oauth' } });
      },
    },
  );
  assert.equal(erg.ok, true);
  assert.equal(erg.extern_id, 't-oauth');
  assert.equal(aufrufe[0].url, 'https://api.x.com/2/oauth2/token');
  assert.equal(aufrufe[0].init.method, 'POST');
  assert.equal(aufrufe[0].init.headers['Content-Type'], 'application/x-www-form-urlencoded');
  assert.equal(
    aufrufe[0].init.headers.Authorization,
    'Basic ' + Buffer.from(X_CLIENT + ':' + X_SECRET).toString('base64'),
  );
  const form = new URLSearchParams(aufrufe[0].init.body);
  assert.equal(form.get('grant_type'), 'refresh_token');
  assert.equal(form.get('refresh_token'), X_REFRESH);
  assert.equal(form.get('client_id'), null);
  assert.equal(aufrufe[1].init.headers.Authorization, 'Bearer ' + X_ACCESS);
  assert.equal(gespeichert.length, 1);
  assert.equal(gespeichert[0].schluessel, 'brand-a|x|brand-a');
  assert.equal(gespeichert[0].felder.refresh_token, X_REFRESH_NEU);
  assert.equal(gespeichert[0].felder.token, X_ACCESS);
  assert.equal(zugang.refresh_token, X_REFRESH_NEU);
  assert.equal(zugang.token, X_ACCESS);
});

test('X ohne client_secret schickt client_id im Body und behält den alten Refresh-Token wenn keiner neu kommt', async () => {
  const x = adapterFuer('x');
  let form = null;
  const gespeichert = [];
  const erg = await x.veroeffentlichen(
    { text: 'Public', medien: [], schluessel: 'brand-a|x|brand-a' },
    { refresh_token: X_REFRESH, client_id: X_CLIENT },
    {
      speichereKanalZugang: async (_s, felder) => {
        gespeichert.push(felder);
        return { ok: true };
      },
      sende: async (url, init) => {
        if (String(url).includes('/oauth2/token')) {
          form = new URLSearchParams(init.body);
          assert.equal(init.headers.Authorization, undefined);
          return antwort(200, { access_token: X_ACCESS, expires_in: 7200 });
        }
        return antwort(200, { data: { id: 't-public' } });
      },
    },
  );
  assert.equal(erg.ok, true);
  assert.equal(form.get('client_id'), X_CLIENT);
  assert.equal(gespeichert[0].refresh_token, X_REFRESH);
});

test('X-Refresh-Fehler nennt keine Geheimnisse und postet nicht', async () => {
  const x = adapterFuer('x');
  const urls = [];
  const erg = await x.veroeffentlichen(
    { text: 'Nein', medien: [], schluessel: 'brand-a|x|brand-a' },
    { refresh_token: X_REFRESH, client_id: X_CLIENT, client_secret: X_SECRET, token: X_ALT },
    {
      speichereKanalZugang: async () => ({ ok: true }),
      sende: async (url) => {
        urls.push(String(url));
        return antwort(400, {
          error: 'invalid_grant',
          error_description: 'kaputt ' + X_REFRESH + ' ' + X_SECRET + ' ' + X_CLIENT + ' ' + X_ALT,
        });
      },
    },
  );
  assert.equal(erg.ok, false);
  assert.match(erg.grund, /HTTP 400/);
  for (const geheim of [X_REFRESH, X_SECRET, X_CLIENT, X_ALT]) {
    assert.equal(erg.grund.includes(geheim), false, geheim);
  }
  assert.equal(urls.some((u) => u.includes('/2/tweets')), false);
});

test('X bricht ab, wenn der neue Refresh-Token nicht gespeichert werden kann', async () => {
  const x = adapterFuer('x');
  const urls = [];
  const erg = await x.veroeffentlichen(
    { text: 'Speichern', medien: [], schluessel: 'brand-a|x|brand-a' },
    { refresh_token: X_REFRESH, client_id: X_CLIENT, client_secret: X_SECRET },
    {
      speichereKanalZugang: async () => ({ ok: false }),
      sende: async (url) => {
        urls.push(String(url));
        if (String(url).includes('/oauth2/token')) {
          return antwort(200, { access_token: X_ACCESS, refresh_token: X_REFRESH_NEU, expires_in: 7200 });
        }
        throw new Error('Tweet darf nicht kommen');
      },
    },
  );
  assert.equal(erg.ok, false);
  assert.match(erg.grund, /nicht gespeichert/);
  assert.equal(erg.grund.includes(X_REFRESH_NEU), false);
  assert.equal(urls.some((u) => u.includes('/2/tweets')), false);
});

test('bekannte Adapter und Aufgaben-Plattformen bleiben getrennt', () => {
  const codes = bekannteCodes();
  for (const code of ['instagram', 'tiktok', 'youtube', 'x', 'linkedin', 'bluesky', 'mastodon', 'pinterest', 'reddit', 'resend', 'tumblr', 'hashnode']) {
    assert.equal(adapterFuer(code).kannSenden, true, code);
    assert.equal(codes.includes(code), true, code);
  }
  for (const code of ['kick', 'medium', 'twitch', 'xing', 'substack', 'snapchat', 'podcast']) {
    assert.equal(adapterFuer(code).kannSenden, false, code);
  }
});
