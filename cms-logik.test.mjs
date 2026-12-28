import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const cms = require('./cms-logik.js');
const hier = path.dirname(fileURLToPath(import.meta.url));

test('Marken, Sprache und Format', () => {
  assert.equal(cms.markeLabel('brand-a'), 'Brand A');
  assert.equal(cms.markeLabel('brand-b'), 'Brand B');
  assert.equal(cms.spracheFuer('brand-c'), 'en');
  assert.equal(cms.spracheFuer("brand-b"), 'de');
  assert.equal(cms.spracheLabel('en'), 'English');
  assert.equal(cms.formatAus('instagram', [{ art: 'video' }]), 'Reel');
  assert.equal(cms.formatAus('instagram', [{ art: 'bild' }, { art: 'bild' }]), 'Karussell');
  assert.equal(cms.formatAus('tiktok', []), 'TikTok');
  assert.equal(cms.formatAus('x', [], 'X'), 'X');
});

test('Pipeline folgt dem Status und umgeht die Freigabe nicht', () => {
  assert.equal(cms.pipelineVon({ status: 'entwurf', pipeline: 'pruefung' }), 'pruefung');
  assert.equal(cms.pipelineVon({ status: 'entwurf' }), 'entwurf');
  assert.equal(cms.pipelineVon({ status: 'freigegeben', pipeline: 'entwurf' }), 'geplant');
  assert.equal(cms.pipelineVon({ status: 'manuell' }), 'geplant');
  assert.equal(cms.pipelineVon({ status: 'veroeffentlicht' }), 'veroeffentlicht');
  assert.equal(cms.inFreigabe({ status: 'entwurf', pipeline: 'freigabe' }, true), true);
  assert.equal(cms.inFreigabe({ status: 'freigegeben', freigabe: 'freigegeben' }, true), false);
});

test('Kanalstand unterscheidet Schnittstelle, Handarbeit und unbestätigt', () => {
  assert.equal(cms.kanalStand({ aktiv: true, bestaetigt: true, veroeffentlichung: 'official_api', anschluss: 'bereit', automatisch: true }).schluessel, 'bereit');
  assert.equal(cms.kanalStand({ aktiv: true, bestaetigt: true, veroeffentlichung: 'official_api', anschluss: 'aus', automatisch: true }).schluessel, 'aus');
  assert.equal(cms.kanalStand({ aktiv: true, bestaetigt: true, veroeffentlichung: 'manual' }).schluessel, 'manuell');
  assert.equal(cms.kanalStand({ aktiv: true, bestaetigt: false, veroeffentlichung: 'official_api' }).schluessel, 'unbestaetigt');
});

test('Filter nach Marke, Format und Suche', () => {
  const b = { marke: 'brand-c', plattform_code: 'instagram', titel: 'Gift reel', text: 'Hello', medien: [{ art: 'video' }], status: 'entwurf' };
  assert.equal(cms.passtBeitrag(b, { handle: 'brand-c' }, { marke: 'brand-c', format: 'Reel' }), true);
  assert.equal(cms.passtBeitrag(b, { handle: 'brand-c' }, { marke: "brand-b" }), false);
  assert.equal(cms.passtBeitrag(b, { handle: 'brand-c' }, { q: 'gift reel' }), true);
});

test('Main und Masse bleiben getrennt', () => {
  assert.equal(cms.kontoArtVon({ handle: 'brand-a', plattform_code: 'instagram' }), 'main');
  assert.equal(cms.kontoArtVon({ handle: 'brand-b', plattform_code: 'instagram' }), 'main');
  assert.equal(cms.kontoArtVon({ handle: 'brand-c', plattform_code: 'instagram' }), 'main');
  assert.equal(cms.kontoArtVon({ handle: 'brand-b', plattform_code: 'snapchat' }), 'main');
  assert.equal(cms.kontoArtVon({ handle: 'brand-a-clips', plattform_code: 'instagram' }), 'masse');
  assert.equal(cms.kontoArtVon({ handle: 'brand-a-clips', plattform_code: 'tiktok' }), 'masse');
  assert.equal(cms.kontoArtVon({ handle: 'brand-b-de', plattform_code: 'instagram' }), 'masse');
  assert.equal(cms.kontoArtVon({ handle: 'brand-b-world', plattform_code: 'tiktok' }), 'masse');
  assert.equal(cms.kontoArtVon({ handle: 'brand-b-city-b', plattform_code: 'instagram' }), 'sonst');
  assert.equal(cms.mischenVerboten([
    { handle: 'brand-a', plattform_code: 'instagram' },
    { handle: 'brand-a-clips', plattform_code: 'instagram' },
  ]), true);
  assert.equal(cms.mischenVerboten([
    { handle: 'brand-a', plattform_code: 'instagram' },
    { handle: 'brand-b', plattform_code: 'tiktok' },
  ]), false);
  const b = { marke: 'brand-a', plattform_code: 'instagram', titel: 'Clip', text: 'x', medien: [], status: 'entwurf' };
  assert.equal(cms.passtBeitrag(b, { handle: 'brand-a-clips' }, { konto_art: 'main' }), false);
  assert.equal(cms.passtBeitrag(b, { handle: 'brand-a-clips' }, { konto_art: 'masse' }), true);
  assert.equal(cms.passtKanal({ handle: 'brand-a', marke: 'brand-a', plattform_code: 'instagram', plattform: 'Instagram', url: '' }, { konto_art: 'main' }), true);
});

test('Trial-Reel-Badge unterscheidet Main-Feed und Auto-Graduation', () => {
  assert.equal(cms.trialReelLabel({ zusatz: {} }), '');
  assert.equal(cms.trialReelLabel({ zusatz: { trial_reel: true } }), 'Trial Reel');
  assert.equal(cms.trialReelLabel({ zusatz: { trial_params: { graduation_strategy: 'MANUAL' } } }), 'Trial Reel');
  assert.equal(cms.trialReelLabel({
    zusatz: { trial_reel: true, trial_graduation_strategy: 'SS_PERFORMANCE' },
  }), 'Trial Reel · Auto');
  assert.equal(cms.trialReelLabel({
    zusatz: { trial_params: { graduation_strategy: 'ss_performance' } },
  }), 'Trial Reel · Auto');
  assert.equal(cms.trialReelLabel({
    plattform_code: 'instagram',
    zusatz: { trial_reel: true },
  }), 'Trial Reel');
  assert.equal(cms.trialReelLabel({
    plattform_code: 'tiktok',
    zusatz: { trial_reel: true },
  }), '');
});

test('Snapchat-Export und Video-Hinweis', () => {
  const spotlight = {
    plattform_code: 'snapchat', titel: 'Abendclip', text: 'Kurz und klar.',
    medien: [{ art: 'video', name: 'abend.mp4' }],
    zusatz: { snap_typ: 'spotlight', snap_tags: 'brand-b', snap_link: 'https://brand-b.example', snap_sound: 'Original' },
  };
  const story = { ...spotlight, zusatz: { snap_typ: 'story' }, format: 'Story' };
  assert.equal(cms.formatAus('snapchat', [{ art: 'video' }]), 'Spotlight');
  assert.equal(cms.formatAus('snapchat', []), 'Story');
  assert.equal(cms.snapTypVon(spotlight), 'spotlight');
  assert.equal(cms.snapTypVon(story), 'story');
  assert.match(cms.snapExportText(spotlight, { handle: 'brand-b', schluessel: cms.SNAP_HAUPT }), /profile\.snapchat\.com/);
  assert.match(cms.snapExportText(story, { handle: 'brand-b' }), /iPhone/);
  assert.equal(cms.snapZielUrl('spotlight'), 'https://profile.snapchat.com');
  assert.equal(cms.snapCaptionText(spotlight), 'Abendclip\n\nKurz und klar.\n\nhttps://brand-b.example\n\nbrand-b');
  assert.deepEqual(cms.snapDownloads(spotlight.medien), []);
  assert.deepEqual(cms.snapDownloads([{ art: 'video', name: 'clip.mp4', url: 'https://cdn.example.test/clip.mp4', pfad: 'u/clip.mp4' }]), [
    { art: 'video', name: 'clip.mp4', url: 'https://cdn.example.test/clip.mp4', pfad: 'u/clip.mp4' },
  ]);
  assert.equal(cms.medienInfo(spotlight.medien).hatVideo, true);
  assert.match(cms.medienInfo(spotlight.medien).text, /abend\.mp4/);
  assert.deepEqual(cms.snapZusatzAus({ snap_typ: 'story', snap_tags: ' a ', snap_link: 'https://brand-b.example' }), {
    snap_typ: 'story', snap_tags: 'a', snap_link: 'https://brand-b.example',
  });
});

test('Resend bleibt in der Plattform-Prüfregel', () => {
  const sql30 = fs.readFileSync(path.join(hier, 'supabase/migrations/0030_cms_masse_snapchat.sql'), 'utf8');
  const sql28 = fs.readFileSync(path.join(hier, 'supabase/migrations/0028_cloud_automatik.sql'), 'utf8');
  assert.equal(cms.plattformCodesErlaubt(sql30), true);
  assert.match(sql28, /'resend'/);
  assert.match(sql30, /'resend'/);
  assert.match(sql30, /0026/);
  assert.equal(sql30.includes('alter table public.content_posts'), false);
  assert.equal(fs.existsSync(path.join(hier, 'supabase/migrations/0026_posting_register.sql')), false);
});

test('Medienvorschau erkennt Video, Karussell, Drive und leere Beiträge', () => {
  assert.equal(cms.driveDateiId('https://drive.google.com/file/d/abc123XYZ/view?usp=sharing'), 'abc123XYZ');
  assert.equal(cms.driveDateiId('https://drive.google.com/open?id=abc123XYZ'), 'abc123XYZ');
  assert.equal(cms.driveVorschauUrl('https://drive.google.com/file/d/abc123XYZ/view'), 'https://drive.google.com/file/d/abc123XYZ/preview');
  assert.equal(cms.driveDateiId('https://example.test/clip.mp4'), '');

  const video = cms.medienVorschau([
    { art: 'video', pfad: 'u/clip.mp4', name: 'clip.mp4' },
  ], (m) => (m.pfad === 'u/clip.mp4' ? 'https://cdn.example.test/clip.mp4' : ''));
  assert.equal(video.typ, 'video');
  assert.equal(video.url, 'https://cdn.example.test/clip.mp4');
  const lokal = cms.medienVorschau([{ art: 'video', url: '/api/rohmaterial/3/download?inline=1' }]);
  assert.equal(lokal.typ, 'video');
  assert.equal(lokal.url, '/api/rohmaterial/3/download?inline=1');

  const drive = cms.medienVorschau([
    { art: 'link', url: 'https://drive.google.com/file/d/abc123XYZ/view', name: 'Rohclip' },
  ]);
  assert.equal(drive.typ, 'drive');
  assert.equal(drive.vorschau, 'https://drive.google.com/file/d/abc123XYZ/preview');

  const karussell = cms.medienVorschau([
    { art: 'bild', url: 'https://cdn.example.test/1.jpg', name: '1' },
    { art: 'bild', url: 'https://cdn.example.test/2.jpg', name: '2' },
    { art: 'bild', url: 'https://cdn.example.test/3.jpg', name: '3' },
  ]);
  assert.equal(karussell.typ, 'karussell');
  assert.equal(karussell.slides.length, 3);

  const linkMedien = [
    { art: 'link', url: 'https://cdn.example.test/a.jpg', name: 'a' },
    { art: 'link', url: 'https://cdn.example.test/b.jpg', name: 'b' },
    { art: 'link', url: 'https://example.supabase.co/storage/v1/object/public/social-media/c.jpg', name: 'c' },
  ];
  const linkKarussell = cms.medienVorschau(linkMedien);
  assert.equal(linkKarussell.typ, 'karussell');
  assert.equal(linkKarussell.slides.length, 3);
  assert.equal(cms.medienInfo(linkMedien).bilder, 3);
  assert.equal(cms.formatAus('instagram', linkMedien), 'Karussell');

  const bild = cms.medienVorschau([{ art: 'bild', url: 'https://cdn.example.test/solo.jpg' }]);
  assert.equal(bild.typ, 'bild');

  const leer = cms.medienVorschau([]);
  assert.equal(leer.typ, 'leer');
  assert.equal(leer.hinweis, 'Kein Video oder Bild hinterlegt');

  const pfad = cms.medienVorschau([{ art: 'video', pfad: 'eingang/roh.mov', name: 'roh.mov' }]);
  assert.equal(pfad.typ, 'pfad');
  assert.match(pfad.hinweis, /roh\.mov|eingang\/roh\.mov/);
});

test('Schubladen-Vorschau zeigt Video, Karussell und Zusatzinhalt', () => {
  const videoHtml = cms.vorschauHtml({
    typ: 'video', url: 'https://cdn.example.test/clip.mp4', name: 'clip.mp4',
  });
  assert.match(videoHtml, /<video[^>]*controls/);
  assert.match(videoHtml, /playsinline/);
  assert.match(videoHtml, /preload="metadata"/);
  assert.match(videoHtml, /Im neuen Tab öffnen/);
  assert.match(videoHtml, /clip\.mp4/);

  const driveHtml = cms.vorschauHtml({
    typ: 'drive',
    url: 'https://drive.google.com/file/d/abc123XYZ/view',
    vorschau: 'https://drive.google.com/file/d/abc123XYZ/preview',
  });
  assert.match(driveHtml, /<iframe[^>]*drive\.google\.com\/file\/d\/abc123XYZ\/preview/);
  assert.match(driveHtml, /Im neuen Tab öffnen/);

  const karussellHtml = cms.vorschauHtml({
    typ: 'karussell',
    slides: [
      { url: 'https://cdn.example.test/1.jpg', name: 'eins' },
      { url: 'https://cdn.example.test/2.jpg', name: 'zwei' },
    ],
    index: 0,
  });
  assert.match(karussellHtml, /1 \/ 2/);
  assert.match(karussellHtml, /data-slide="-1"/);
  assert.match(karussellHtml, /data-slide="1"/);
  assert.match(karussellHtml, /https:\/\/cdn\.example\.test\/1\.jpg/);

  const leerHtml = cms.vorschauHtml({ typ: 'leer', hinweis: 'Kein Video oder Bild hinterlegt' });
  assert.match(leerHtml, /Kein Video oder Bild hinterlegt/);

  const felder = cms.inhaltAbschnitte({
    titel: 'Hook',
    text: 'Caption',
    format: 'Karussell',
    sprache: 'de',
    qc_notiz: 'Bitte Untertitel',
    aenderung_notiz: '',
    ergebnis: '',
    extern_id: 'ig-1',
    zusatz: { snap_typ: 'spotlight', snap_tags: 'brand-b', snap_link: 'https://brand-b.example', snap_sound: 'Original' },
    medien: [{ art: 'link', url: 'https://brand-b.example', name: 'Seite' }],
  });
  assert.equal(felder.some((f) => f.label === 'Format' && f.wert === 'Karussell'), true);
  assert.equal(felder.some((f) => f.label === 'Snapchat-Tags' && f.wert === 'brand-b'), true);
  assert.equal(felder.some((f) => f.label === 'Prüfung' && f.wert === 'Bitte Untertitel'), true);
  assert.equal(felder.some((f) => /Seite|brand-b\.example/.test(f.wert)), true);
});

test('Mehrere öffentliche Medien-Links bleiben als Liste erhalten', () => {
  const gelesen = cms.medienLinksAusText('https://cdn.example.test/1.jpg\nhttps://cdn.example.test/2.jpg\nhttps://cdn.example.test/3.jpg');
  assert.equal(gelesen.ok, true);
  assert.deepEqual(gelesen.urls, [
    'https://cdn.example.test/1.jpg',
    'https://cdn.example.test/2.jpg',
    'https://cdn.example.test/3.jpg',
  ]);
  assert.equal(cms.medienLinksAusText('http://unsicher.test/a.jpg').ok, false);
  assert.match(fs.readFileSync(path.join(hier, 'cms.js'), 'utf8'), /medienLinksAusText/);
  assert.match(fs.readFileSync(path.join(hier, 'cms.js'), 'utf8'), /Öffentliche Medien-Links/);
});

test('CMS-Dateien halten die Freigabe und enthalten keine Schlüssel', () => {
  const html = fs.readFileSync(path.join(hier, 'content.html'), 'utf8');
  const sql = fs.readFileSync(path.join(hier, 'supabase/migrations/0027_cms.sql'), 'utf8');
  assert.match(html, /cms\.js/);
  assert.match(html, /content\.js/);
  assert.match(html, /cloud-automatik-logik\.js/);
  assert.match(fs.readFileSync(path.join(hier, 'cms.js'), 'utf8'), /snapchatHtml/);
  assert.match(fs.readFileSync(path.join(hier, 'supabase/schema.sql'), 'utf8'), /konto_art/);
  assert.match(fs.readFileSync(path.join(hier, 'cms-logik.js'), 'utf8'), /Mac-Planer \(Fallback\)/);
  assert.match(sql, /pipeline/);
  assert.match(sql, /Ohne Freigabe|freigabe/);
  assert.equal(sql.includes('alter table public.content_posts'), false);
  assert.equal(/eyJ[A-Za-z0-9_-]{20,}/.test(fs.readFileSync(path.join(hier, 'cms.js'), 'utf8')), false);
  const kanaele = JSON.parse(fs.readFileSync(path.join(hier, 'publisher/kanaele.json'), 'utf8'));
  assert.equal(kanaele.length, 7);
  assert.equal(kanaele.filter((k) => k.aktiv !== false).length, 7);
  assert.equal(kanaele.find((k) => k.schluessel === 'brand-a|instagram|brand-a').konto_art, 'main');
  assert.equal(kanaele.find((k) => k.schluessel === 'brand-a|tiktok|brand-a-clips').konto_art, 'masse');
  assert.equal(kanaele.find((k) => k.schluessel === 'brand-b|snapchat|brand-b').aktiv, true);
});
