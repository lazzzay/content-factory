import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const L = require('./ideen-logik.js');
const hier = path.dirname(fileURLToPath(import.meta.url));

function idee(extra) {
  return Object.assign({
    id: 1,
    created_at: '2026-12-20T10:00:00.000Z',
    marke: 'brand-a',
    format: 'reel_filmen',
    status: 'neu',
    titel: 'Hook testen',
    hook: 'Erster Satz',
    skript: 'Shot 1',
    quelle: '',
    erstellt_von: 'brand-a',
    prioritaet: 'normal',
    notiz: '',
  }, extra);
}

test('Labels und Optionen sind deutsch und vollständig', () => {
  assert.deepEqual(L.MARKE_OPTIONEN.map((o) => o.label), ['Brand B', 'Brand C', 'Brand A']);
  assert.equal(L.formatLabel('reel_filmen'), 'Reel (Filmen)');
  assert.equal(L.formatLabel('reel_animiert'), 'Reel (Animiert)');
  assert.equal(L.statusLabel('will_filmen'), 'Will ich filmen');
  assert.equal(L.prioritaetLabel('hoch'), 'Hoch');
  assert.equal(L.FORMAT_OPTIONEN.length, 6);
  assert.equal(L.STATUS_OPTIONEN.length, 5);
});

test('Filter nach Marke, Format, Status und Suche', () => {
  const liste = [
    idee({ id: 1, marke: 'brand-b', titel: 'See-Reel', hook: 'Produkt-Update' }),
    idee({ id: 2, marke: 'brand-c', format: 'newsletter', status: 'neu', titel: 'Gift guide', erstellt_von: 'Alex' }),
    idee({ id: 3, marke: 'brand-a', format: 'karussell', status: 'in_produktion', skript: 'Folie zwei' }),
    idee({ id: 4, marke: 'brand-b', status: 'verworfen', titel: 'Alt' }),
  ];
  assert.deepEqual(L.filterIdeen(liste, { marke: 'brand-b', status: 'alle' }).map((i) => i.id), [1, 4]);
  assert.deepEqual(L.filterIdeen(liste, { format: 'newsletter', status: 'alle' }).map((i) => i.id), [2]);
  assert.deepEqual(L.filterIdeen(liste, { status: 'in_produktion' }).map((i) => i.id), [3]);
  assert.deepEqual(L.filterIdeen(liste, { suche: 'alex', status: 'alle' }).map((i) => i.id), [2]);
  assert.deepEqual(L.filterIdeen(liste, { suche: 'folie', status: 'alle' }).map((i) => i.id), [3]);
  assert.deepEqual(L.filterIdeen(liste, { status: 'offen' }).map((i) => i.id), [1, 2, 3]);
});

test('Zum Filmen zeigt nur offene reel_filmen, außer Status ist ausdrücklich gesetzt', () => {
  const liste = [
    idee({ id: 1, format: 'reel_filmen', status: 'neu' }),
    idee({ id: 2, format: 'reel_filmen', status: 'will_filmen' }),
    idee({ id: 3, format: 'reel_filmen', status: 'umgesetzt' }),
    idee({ id: 4, format: 'reel_filmen', status: 'verworfen' }),
    idee({ id: 5, format: 'karussell', status: 'neu' }),
    idee({ id: 6, format: 'reel_animiert', status: 'neu' }),
  ];
  assert.deepEqual(L.filterIdeen(liste, { filter: 'zum_filmen' }).map((i) => i.id), [1, 2]);
  assert.deepEqual(L.filterIdeen(liste, { filter: 'zum_filmen', status: 'umgesetzt' }).map((i) => i.id), [3]);
  assert.deepEqual(L.filterIdeen(liste, { filter: 'zum_filmen', status: 'verworfen' }).map((i) => i.id), [4]);
  assert.deepEqual(L.filterIdeen(liste, { filter: 'zum_filmen', marke: 'brand-c' }).map((i) => i.id), []);
});

test('Sortierung: Priorität hoch vor normal vor niedrig, dann neueste zuerst', () => {
  const liste = [
    idee({ id: 1, prioritaet: 'niedrig', created_at: '2026-12-22T10:00:00.000Z' }),
    idee({ id: 2, prioritaet: 'hoch', created_at: '2026-12-20T10:00:00.000Z' }),
    idee({ id: 3, prioritaet: 'hoch', created_at: '2026-12-21T10:00:00.000Z' }),
    idee({ id: 4, prioritaet: 'normal', created_at: '2026-12-23T10:00:00.000Z' }),
  ];
  assert.deepEqual(L.sortiereIdeen(liste).map((i) => i.id), [3, 2, 4, 1]);
  assert.deepEqual(L.sichtbareIdeen(liste, { status: 'alle' }).map((i) => i.id), [3, 2, 4, 1]);
});

test('Quick-Add prüft Pflichtfelder und setzt Standardwerte', () => {
  const fehlt = L.bauNeueIdeePayload({ titel: '  ', marke: 'brand-b', format: 'reel_filmen' });
  assert.equal(fehlt.ok, false);
  assert.equal(L.bauNeueIdeePayload({ titel: 'Idee', marke: '', format: 'reel_filmen' }).ok, false);
  assert.equal(L.bauNeueIdeePayload({ titel: 'Idee', marke: 'brand-b', format: '' }).ok, false);
  const gut = L.bauNeueIdeePayload({
    titel: '  Nachtbus  ',
    marke: 'brand-b',
    format: 'reel_filmen',
    hook: 'Letzte Bahn',
  });
  assert.equal(gut.ok, true);
  assert.equal(gut.payload.titel, 'Nachtbus');
  assert.equal(gut.payload.status, 'neu');
  assert.equal(gut.payload.erstellt_von, 'brand-a');
  assert.equal(gut.payload.prioritaet, 'normal');
  assert.equal(gut.payload.quelle, '');
});

test('Quelle erlaubt nur http und https, nie javascript:', () => {
  assert.equal(L.quelleSicher('').ok, true);
  assert.equal(L.quelleSicher('https://example.com/a').ok, true);
  assert.equal(L.quelleSicher('http://example.com/a').wert.startsWith('http://'), true);
  assert.equal(L.quelleSicher('javascript:alert(1)').ok, false);
  assert.equal(L.quelleSicher('JAVASCRIPT:alert(1)').ok, false);
  assert.equal(L.quelleSicher('data:text/html,hi').ok, false);
  const schlecht = L.bauNeueIdeePayload({
    titel: 'X', marke: 'brand-c', format: 'text_post', quelle: 'javascript:alert(1)',
  });
  assert.equal(schlecht.ok, false);
});

test('HTML-Escaping und Markdown bleiben XSS-sicher', () => {
  assert.equal(L.escapeHtml('<b>&"\''), '&lt;b&gt;&amp;&quot;&#39;');
  const html = L.formatTextHtml('Hallo <script>alert(1)</script>\n\n- **fett**\n- <img src=x onerror=alert(1)>');
  assert.equal(html.includes('<script>'), false);
  assert.equal(html.includes('<img'), false);
  assert.match(html, /&lt;script&gt;/);
  assert.match(html, /<strong>fett<\/strong>/);
  assert.match(html, /&lt;img src=x onerror=alert\(1\)&gt;/);
  assert.equal(L.formatTextHtml(''), '');
});

test('URL-Filter lesen und schreiben marke, filter und status', () => {
  const f = L.leseFilterAusSuche('?marke=brand-b&filter=zum_filmen&status=will_filmen');
  assert.equal(f.marke, 'brand-b');
  assert.equal(f.filter, 'zum_filmen');
  assert.equal(f.status, 'will_filmen');
  assert.equal(L.schreibeFilterInSuche(f), '?marke=brand-b&filter=zum_filmen&status=will_filmen');
  assert.equal(L.leseFilterAusSuche('?marke=hack').marke, '');
  assert.equal(L.schreibeFilterInSuche({ status: 'offen' }), '');
});

test('vercel.json rewrite /ideen und Nav-Links auf den CMS-Seiten', () => {
  const vercel = JSON.parse(fs.readFileSync(path.join(hier, 'vercel.json'), 'utf8'));
  const rewrite = (vercel.rewrites || []).find((r) => r.source === '/ideen');
  assert.ok(rewrite);
  assert.equal(rewrite.destination, '/ideen.html');
  assert.equal(vercel.functions['api/cloud-automatik.mjs'].maxDuration, 300);
  for (const datei of ['index.html', 'content.html', 'review.html', 'rohmaterial.html', 'ideen.html']) {
    const html = fs.readFileSync(path.join(hier, datei), 'utf8');
    assert.match(html, /href="\/ideen"/, datei + ' ohne Ideen-Link');
  }
  const ideen = fs.readFileSync(path.join(hier, 'ideen.html'), 'utf8');
  assert.match(ideen, /ideen-logik\.js/);
  assert.match(ideen, /@supabase\/supabase-js@2\.45\.4/);
  assert.match(ideen, /\+ Neue Idee/);
  assert.match(fs.readFileSync(path.join(hier, 'ideen.js'), 'utf8'), /content_ideen/);
});

test('0035_content_ideen.sql hat Schema, Checks, Indexe und RLS', () => {
  assert.equal(fs.existsSync(path.join(hier, 'supabase/migrations/0034_content_ideen.sql')), false);
  const sql = fs.readFileSync(path.join(hier, 'supabase/migrations/0035_content_ideen.sql'), 'utf8');
  assert.match(sql, /create table if not exists public\.content_ideen/);
  assert.match(sql, /id\s+bigint generated always as identity primary key/);
  assert.match(sql, /marke\s+text not null check \(marke ~ '\^\[a-z0-9\]\[a-z0-9-\]\{0,38\}\$'\)/);
  assert.match(sql, /format in \('reel_filmen', 'reel_animiert', 'karussell', 'text_post', 'newsletter', 'sonstiges'\)/);
  assert.match(sql, /status in \('neu', 'will_filmen', 'in_produktion', 'umgesetzt', 'verworfen'\)/);
  assert.match(sql, /length\(btrim\(titel\)\) > 0/);
  assert.match(sql, /prioritaet in \('hoch', 'normal', 'niedrig'\)/);
  assert.match(sql, /erstellt_von\s+text not null default 'Team'/);
  assert.match(sql, /content_ideen_marke_status_prio_idx/);
  assert.match(sql, /marke, status, prioritaet, created_at desc/);
  assert.match(sql, /content_ideen_format_status_idx/);
  assert.match(sql, /set_updated_at/);
  assert.match(sql, /enable row level security/);
  assert.match(sql, /content_ideen_lesen/);
  assert.match(sql, /content_ideen_anlegen/);
  assert.match(sql, /ist_mitglied\(\)/);
  assert.match(sql, /ist_mitglied\(array\['gruender'\]\)/);
  assert.match(sql, /drop policy if exists/);
  assert.equal(sql.includes('service_role'), false);
});
