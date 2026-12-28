import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const R = require('./review-logik.js');
const A = require('./cloud-automatik-logik.js');

const opt = { istSlotBrief: A.istSlotBrief };

function post(extra) {
  return Object.assign({
    id: 1,
    marke: "brand-b",
    status: 'entwurf',
    freigabe: 'offen',
    titel: 'Reel',
    text: 'Hallo',
    geplant_fuer: '2026-12-24T17:00:00.000Z',
    pipeline: 'freigabe',
    plattform_code: 'x',
    medien: [],
  }, extra);
}

test('Queue nimmt nur offene Entwürfe, ohne Slot-Briefe, sortiert nach Termin', () => {
  const liste = [
    post({ id: 3, geplant_fuer: '2026-12-26T10:00:00.000Z' }),
    post({ id: 1, geplant_fuer: '2026-12-24T10:00:00.000Z' }),
    post({ id: 2, geplant_fuer: null }),
    post({ id: 4, status: 'freigegeben', freigabe: 'freigegeben' }),
    post({ id: 5, freigabe: 'abgelehnt' }),
    post({ id: 6, titel: 'Slot-Brief Instagram', text: A.briefText({ handle: 'brand-b', plattform: 'Instagram', marke: "brand-b" }, '2026-12-24') }),
    post({ id: 7, text: A.SLOT_MARKE + '\nBitte Inhalt' }),
  ];
  const q = R.queueFiltern(liste, opt);
  assert.deepEqual(q.map((b) => b.id), [1, 3, 2]);
  assert.equal(R.istReviewbar(liste[5], opt), false);
  assert.equal(R.istReviewbar(liste[6], opt), false);
});

test('Markenfilter und Zähler zählen nur reviewbare Posts', () => {
  const liste = [
    post({ id: 1, marke: "brand-b" }),
    post({ id: 2, marke: 'brand-c' }),
    post({ id: 3, marke: 'brand-a' }),
    post({ id: 4, marke: 'brand-a' }),
    post({ id: 5, marke: "brand-b", titel: 'Slot-Brief x', text: 'x' }),
    post({ id: 6, marke: 'brand-c', status: 'manuell', freigabe: 'freigegeben' }),
  ];
  assert.equal(R.zaehler(liste, opt), 4);
  assert.equal(R.zaehlerText(R.zaehler(liste, opt)), 'Noch 4 Posts offen');
  assert.deepEqual(R.queueFiltern(liste, Object.assign({ marke: "brand-b" }, opt)).map((b) => b.id), [1]);
  assert.deepEqual(R.queueFiltern(liste, Object.assign({ marke: 'brand-c' }, opt)).map((b) => b.id), [2]);
  assert.equal(R.zaehler(liste, Object.assign({ marke: 'brand-a' }, opt)), 2);
  assert.equal(R.zaehlerText(0), 'Noch 0 Posts offen');
});

test('Feedback-Notiz setzt Datum, Tags, Text und kürzt auf 1000 Zeichen', () => {
  const note = R.feedbackNotiz({
    tags: ['Hook stärker', 'Caption anpassen'],
    text: 'Bitte den ersten Satz kürzen',
    datum: '23.12.',
  });
  assert.equal(note, '[Review 23.12.] Hook stärker, Caption anpassen — Bitte den ersten Satz kürzen');
  assert.equal(R.feedbackNotiz({ tags: ['Brand-Ton'], datum: '23.12.' }), '[Review 23.12.] Brand-Ton');
  assert.equal(R.feedbackNotiz({ ohneFeedback: true, datum: '23.12.' }), '[Review 23.12.] Ohne Feedback');
  const lang = R.feedbackNotiz({ tags: ['Hook stärker'], text: 'x'.repeat(1200), datum: '23.12.' });
  assert.equal(lang.length, 1000);
  assert.ok(lang.startsWith('[Review 23.12.] Hook stärker — '));
});

test('Gesten sperren die Achse und entscheiden erst über der Schwelle', () => {
  assert.equal(R.gestenAchse({ dx: 4, dy: 3 }), '');
  assert.equal(R.gestenAchse({ dx: 20, dy: 6 }), 'x');
  assert.equal(R.gestenAchse({ dx: 6, dy: 22 }), 'y');
  assert.equal(R.gestenAchse({ dx: 40, dy: 2, achse: 'y' }), 'y');
  assert.equal(R.gestenEntscheidung({ dx: 120, dy: 4, achse: 'x' }), 'freigeben');
  assert.equal(R.gestenEntscheidung({ dx: -130, dy: 8, achse: 'x' }), 'ueberarbeiten');
  assert.equal(R.gestenEntscheidung({ dx: 40, dy: 2, achse: 'x' }), 'keine');
  assert.equal(R.gestenEntscheidung({ dx: 140, dy: 80, achse: 'y' }), 'keine');
  assert.equal(R.vxAusProben([{ x: 10, t: 0 }, { x: 70, t: 80 }]), 0.75);
  assert.equal(R.vxAusProben([{ x: 4, t: 10 }]), 0);
  assert.equal(R.gestenEntscheidung({ dx: 42, dy: 2, achse: 'x', vx: 0.8 }), 'freigeben');
  assert.equal(R.gestenEntscheidung({ dx: -44, dy: 3, achse: 'x', vx: -0.9 }), 'ueberarbeiten');
  assert.equal(R.gestenEntscheidung({ dx: 42, dy: 2, achse: 'x', vx: 0.2 }), 'keine');
  assert.equal(R.gestenEntscheidung({ dx: 18, dy: 2, achse: 'x', vx: 1.4 }), 'keine');
  assert.equal(R.gestenEntscheidung({ dx: 42, dy: 2, achse: 'x', vx: -0.9 }), 'keine');
  assert.equal(R.gestenEntscheidung({ dx: 42, dy: 2, achse: 'y', vx: 1.2 }), 'keine');
  assert.equal(R.stapelFortschritt(0), 0);
  assert.equal(R.stapelFortschritt(48), 0.5);
  assert.equal(R.stapelFortschritt(140), 1);
  assert.match(R.stapelStand(0).transform, /translate3d\(0,10px,0\) scale\(0\.96\)/);
  assert.match(R.stapelStand(96).transform, /translate3d\(0,0px,0\) scale\(1\)/);
  assert.match(R.rausTransform(40, 10, 400), /translate3d\(512px,/);
  assert.equal(R.darfKarteZiehen({ karussell: true }), false);
  assert.equal(R.darfKarteZiehen({ video: true }), false);
  assert.equal(R.darfKarteZiehen({ knopf: true }), false);
  assert.equal(R.darfKarteZiehen({ link: true }), false);
  assert.equal(R.darfKarteZiehen({ zoom: true }), false);
  assert.equal(R.darfKarteZiehen({}), true);
});

test('Tastatur ignoriert Pfeile bei Sheet, Feldern und Modifiern', () => {
  assert.equal(R.tastaturAktion({ key: 'ArrowRight' }, { sheetOffen: false }), 'freigeben');
  assert.equal(R.tastaturAktion({ key: 'ArrowLeft' }, { sheetOffen: false }), 'feedback');
  assert.equal(R.tastaturAktion({ key: 'ArrowRight' }, { sheetOffen: true }), '');
  assert.equal(R.tastaturAktion({ key: 'ArrowLeft' }, { sheetOffen: true }), '');
  assert.equal(R.tastaturAktion({ key: 'Escape' }, { sheetOffen: true }), 'sheet-zu');
  assert.equal(R.tastaturAktion({ key: 'Escape', targetTag: 'textarea' }, { sheetOffen: true }), 'sheet-zu');
  assert.equal(R.tastaturAktion({ key: 'ArrowRight', targetTag: 'textarea' }, { sheetOffen: true }), '');
  assert.equal(R.tastaturAktion({ key: 'ArrowRight', targetTag: 'textarea' }, { sheetOffen: false }), '');
  assert.equal(R.tastaturAktion({ key: 'ArrowRight', targetTag: 'input' }, { sheetOffen: false }), '');
  assert.equal(R.tastaturAktion({ key: 'ArrowLeft', contentEditable: true }, { sheetOffen: false }), '');
  assert.equal(R.tastaturAktion({ key: 'ArrowRight', metaKey: true }, { sheetOffen: false }), '');
  assert.equal(R.tastaturAktion({ key: 'ArrowRight', ctrlKey: true }, { sheetOffen: false }), '');
  assert.equal(R.tastaturAktion({ key: 'ArrowLeft', altKey: true }, { sheetOffen: false }), '');
  assert.equal(R.tastaturAktion({ key: 'ArrowLeft', shiftKey: true }, { sheetOffen: false }), '');
  assert.equal(R.tastaturAktion({ key: 'Escape' }, { lichtOffen: true }), 'licht-zu');
  assert.equal(R.tastaturAktion({ key: 'ArrowRight' }, { lichtOffen: true }), 'licht-weiter');
  assert.equal(R.tastaturAktion({ key: 'ArrowLeft' }, { lichtOffen: true }), 'licht-zurueck');
  assert.equal(R.tastaturAktion({ key: 'ArrowRight' }, { lichtOffen: true, sheetOffen: false }), 'licht-weiter');
  assert.equal(R.tastaturAktion({ key: 'Escape' }, { sheetOffen: true, lichtOffen: true }), 'sheet-zu');
});

test('Undo-Maschine plant, bricht ab und wird nach 5 Sekunden fällig', () => {
  let stand = R.undoLeer();
  assert.equal(stand.pending, null);
  stand = R.undoPlanen(stand, { id: 9, art: 'freigabe' }, 1000);
  assert.equal(stand.pending.id, 9);
  const mitNotiz = R.undoPlanen(R.undoLeer(), { id: 8, art: 'feedback', notiz: '[Review 23.12.] Hook stärker' }, 1000);
  assert.equal(mitNotiz.pending.notiz, '[Review 23.12.] Hook stärker');
  assert.equal(R.undoFaellig(stand, 5999), false);
  assert.equal(R.undoRest(stand, 3000), 3000);
  assert.ok(R.undoAnteil(stand, 1000) > 0.99);
  const zurueck = R.undoAbbrechen(stand);
  assert.equal(zurueck.pending, null);
  assert.equal(zurueck.abgebrochen.id, 9);
  stand = R.undoPlanen(R.undoLeer(), { id: 4, art: 'feedback' }, 0);
  assert.equal(R.undoFaellig(stand, 5000), true);
  const q = R.zurueckNachOben([{ id: 2 }, { id: 3 }], { id: 1 });
  assert.deepEqual(q.map((b) => b.id), [1, 2, 3]);
  assert.deepEqual(R.skipNachHinten([{ id: 1 }, { id: 2 }, { id: 3 }], 1).map((b) => b.id), [2, 3, 1]);
});

test('Pipeline Entwurf bleibt draußen, Prüfung und Freigabe kommen in die Queue', () => {
  const liste = [
    post({ id: 1, pipeline: 'freigabe' }),
    post({ id: 2, pipeline: 'pruefung' }),
    post({ id: 3, pipeline: 'entwurf' }),
    post({ id: 4, pipeline: '' }),
  ];
  assert.deepEqual(R.queueFiltern(liste, opt).map((b) => b.id), [1, 2]);
  assert.equal(R.istReviewbar(post({ pipeline: 'entwurf' }), opt), false);
  assert.equal(R.istReviewbar(post({ pipeline: 'entwurf' }), Object.assign({ hatPipeline: false }, opt)), true);
});

test('Medien-Wächter hält Reel und Karussell ohne Datei aus der Standard-Queue', () => {
  const liste = [
    post({ id: 1, plattform_code: 'instagram', format: 'Reel', medien: [] , text: '0:03-0:10 Hook\n[CAPTION]\nAm Hafen.' }),
    post({ id: 2, plattform_code: 'instagram', format: 'Reel', medien: [{ art: 'video', pfad: 'a/reel.mp4' }] }),
    post({ id: 3, plattform_code: 'instagram', format: 'Karussell', medien: [{ art: 'bild', url: 'https://cdn.example.test/1.jpg' }, { art: 'bild', url: 'https://cdn.example.test/2.jpg' }] }),
    post({ id: 4, plattform_code: 'linkedin', format: 'LinkedIn', medien: [], text: 'Nur Text' }),
    post({ id: 5, plattform_code: 'substack', format: 'Substack', titel: 'Brief', text: 'Hallo Leser' }),
  ];
  assert.deepEqual(R.queueFiltern(liste, opt).map((b) => b.id), [2, 3, 4, 5]);
  assert.deepEqual(R.queueFiltern(liste, Object.assign({ skripte: true }, opt)).map((b) => b.id), [1]);
  assert.equal(R.skriptZaehler(liste, opt), 1);
  assert.equal(R.captionAusText('0:03-0:10 Hook\n[CAPTION]\nAm Hafen.'), 'Am Hafen.');
  assert.match(R.mockupHtml(liste[1], { handle: 'brand-b' }, { urlVon: (m) => 'https://cdn.example.test/' + m.pfad }), /review-reel instagram/);
  assert.match(R.mockupHtml(liste[2], { handle: 'brand-b' }, { urlVon: (m) => m.url }), /1\/2/);
  assert.match(R.mockupHtml(liste[4], { handle: 'brand-a' }, {}), /review-newsletter/);
  assert.match(R.mockupHtml(liste[3], { handle: 'content-factory' }, {}), /feed-linkedin/);
  assert.match(R.mockupHtml(liste[0], { handle: 'brand-b' }, {}), /Medien fehlen/);
  assert.doesNotMatch(R.mockupHtml(liste[0], { handle: 'brand-b' }, {}), /Video wird geladen/);
});

test('Zähler zieht pending Undo sofort ab und Newsletter wiederholt den Preheader nicht', () => {
  const liste = [
    post({ id: 1, pipeline: 'freigabe' }),
    post({ id: 2, pipeline: 'freigabe' }),
    post({ id: 3, pipeline: 'pruefung' }),
  ];
  assert.equal(R.zaehlerOffen(liste, opt), 3);
  assert.equal(R.zaehlerOffen(liste, opt, 2), 2);
  assert.equal(R.zaehlerText(R.zaehlerOffen(liste, opt, 2)), 'Noch 2 Posts offen');
  const teile = R.newsletterTeile({
    titel: 'Warum KI-Workflows ohne klare QA-Schleife scheitern',
    text: 'Drei konkrete Muster aus 40 Kundenprojekten – und wie du sie heute früh prüfst.\n\nHallo zusammen,\n\nText.',
  });
  assert.equal(teile.preheader, 'Drei konkrete Muster aus 40 Kundenprojekten – und wie du sie heute früh prüfst.');
  assert.equal(teile.body.includes(teile.preheader), false);
  assert.match(teile.body, /Hallo zusammen/);
  assert.match(teile.body, /\n\n/);
});

test('Newsletter-Body behält Absätze, damit Überschriften und Listen gerendert werden', () => {
  const beitrag = {
    titel: 'Warum QA zählt',
    text: 'Drei konkrete Muster aus der Praxis.\n\n## Drei Muster\n\n- Erstes Muster\n- Zweites Muster\n\nSchluss.',
    plattform_code: 'substack',
    format: 'Newsletter',
  };
  const teile = R.newsletterTeile(beitrag);
  assert.equal(teile.preheader, 'Drei konkrete Muster aus der Praxis.');
  assert.match(teile.body, /^## Drei Muster\n\n- Erstes Muster\n- Zweites Muster\n\nSchluss\.$/);
  const html = R.mockupHtml(beitrag, { handle: 'content-factory' }, {});
  assert.match(html, /<h2>Drei Muster<\/h2>/);
  assert.match(html, /<ul><li>Erstes Muster<\/li><li>Zweites Muster<\/li><\/ul>/);
  assert.doesNotMatch(html, /## Drei Muster/);
  assert.doesNotMatch(html, /- Erstes Muster/);
});

test('TikTok mit Bildfolien ist ein Karussell, mit Video bleibt ein Reel', () => {
  const bilder = [
    { art: 'bild', url: 'https://cdn.example.test/tt-1.jpg' },
    { art: 'bild', url: 'https://cdn.example.test/tt-2.jpg' },
    { art: 'bild', url: 'https://cdn.example.test/tt-3.jpg' },
  ];
  const slideshow = post({
    id: 40, plattform_code: 'tiktok', format: 'TikTok', medien: bilder, text: '[CAPTION]\nDrei Folien.',
  });
  const explizit = post({
    id: 41, plattform_code: 'tiktok', format: 'Karussell', medien: bilder, text: 'Slideshow',
  });
  const video = post({
    id: 42, plattform_code: 'tiktok', format: 'TikTok', medien: [{ art: 'video', url: 'https://cdn.example.test/clip.mp4' }],
  });
  assert.equal(R.mockupArt(slideshow), 'karussell');
  assert.equal(R.mockupArt(explizit), 'karussell');
  assert.equal(R.mockupArt(video), 'reel');
  const html = R.mockupHtml(slideshow, { handle: 'brand-b' }, { urlVon: (m) => m.url, slide: 0 });
  assert.match(html, /review-karussell tiktok/);
  assert.match(html, /1\/3/);
  assert.match(html, /review-tt-rail/);
  assert.doesNotMatch(html, /Video wird geladen/);
  assert.match(R.mockupHtml(video, { handle: 'brand-b' }, { urlVon: (m) => m.url }), /review-reel tiktok/);
});

test('Kompakte Zähler, Tipp-Erkennung und Vollbild-Folien bleiben stabil', () => {
  assert.equal(R.zaehlerTextKurz(10), '10 offen');
  assert.equal(R.zaehlerTextKurz(0), '0 offen');
  assert.equal(R.skriptFilterText(0, true), 'Skripte (0)');
  assert.equal(R.skriptFilterText(2, false), 'Nur Skripte / Medien fehlen (2)');
  assert.equal(R.skriptZaehlerText(3, true), '3 Skripte');
  assert.equal(R.istTipp({ dx: 4, dy: -3 }), true);
  assert.equal(R.istTipp({ dx: 18, dy: 2 }), false);
  assert.equal(R.istTipp({ dx: 2, dy: 20 }), false);
  assert.equal(R.lichtIndex(0, -1, 6), 5);
  assert.equal(R.lichtIndex(5, 1, 6), 0);
  assert.equal(R.lichtIndex(2, 0, 6), 2);
  const karussell = post({
    id: 50, plattform_code: 'instagram', format: 'Karussell',
    medien: [
      { art: 'bild', url: 'https://cdn.example.test/1.jpg' },
      { art: 'bild', url: 'https://cdn.example.test/2.jpg' },
    ],
  });
  const html = R.mockupHtml(karussell, { handle: 'brand-b' }, { urlVon: (m) => m.url, slide: 0 });
  assert.match(html, /data-zoom/);
  assert.match(html, /data-zoom-bild/);
  assert.match(html, /Vollbild ansehen/);
  const feed = R.mockupHtml(post({
    id: 51, plattform_code: 'linkedin', format: 'LinkedIn',
    medien: [{ art: 'bild', url: 'https://cdn.example.test/feed.jpg' }],
    text: 'Hallo',
  }), { handle: 'content-factory' }, { urlVon: (m) => m.url });
  assert.match(feed, /review-feed-bildkasten/);
  assert.match(feed, /data-zoom/);
});

test('Karussell-Zeiger ignoriert Abbruch, fremde Pointer und Knöpfe', () => {
  let stand = R.karussellStart({ pointerId: 7, x: 40, y: 80 });
  assert.equal(stand.aktiv, true);
  assert.equal(stand.aktivId, 7);
  assert.equal(R.karussellSollErfassen(stand, { pointerId: 7, x: 44, y: 82 }), false);
  assert.equal(R.karussellSollErfassen(stand, { pointerId: 7, x: 70, y: 84 }), true);
  assert.equal(R.karussellSollErfassen(stand, { pointerId: 7, x: 42, y: 120 }), false);
  const abbruch = R.karussellEnde(stand, { pointerId: 7, x: 40, y: 80, abbruch: true });
  assert.equal(abbruch.stand.aktiv, false);
  assert.equal(abbruch.stand.aktivId, null);
  assert.equal(abbruch.aktion, '');
  stand = R.karussellStart({ pointerId: 7, x: 40, y: 80 });
  const fremd = R.karussellEnde(stand, { pointerId: 8, x: 40, y: 80 });
  assert.equal(fremd.aktion, '');
  assert.equal(fremd.stand.aktiv, true);
  const knopf = R.karussellEnde(stand, { pointerId: 7, x: 40, y: 80, aufKnopf: true });
  assert.equal(knopf.stand.aktiv, false);
  assert.equal(knopf.aktion, '');
  const tipp = R.karussellEnde(stand, { pointerId: 7, x: 42, y: 81 });
  assert.equal(tipp.aktion, 'licht');
  const wisch = R.karussellEnde(stand, { pointerId: 7, x: -20, y: 84 });
  assert.equal(wisch.aktion, 'blaettern');
  assert.equal(wisch.delta, 1);
  assert.equal(R.karussellStart({ pointerId: 3, x: 10, y: 10, aufKnopf: true }).aktiv, false);
});
