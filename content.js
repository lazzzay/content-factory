/* Content-Seite der Content Factory (/content): Kalender mit Tag, Woche und Monat, Vorschaubilder, Detail mit Video und Caption,
   Verschieben per Ziehen oder im Detail. Nutzt `sb` aus content.html.
   Daten: content_posts (Kopie aus den Poster-Systemen, schreibt ein optionales Sync-Skript) und
   content_wuensche (Verschiebe-Wünsche, Migrationen 0017 und 0018). Die Seite ändert nie einen Post direkt: Sie trägt einen
   Wunsch ein, der Mac belegt ihn (Status in_arbeit) und setzt ihn in der Quelle um. Medien liegen im privaten Bucket
   content-medien (signierte Adressen, eine Stunde gültig). */
(function () {
  'use strict';

  const TZ = 'Europe/Berlin';
  const BUCKET = 'content-medien';
  // Öffentlicher Bucket der Poster-Systeme. Nur Adressen in genau diesem Ordner werden als Video oder Bild eingebunden
  // (Prüfung in oeffentlich(), dieselbe Grenze steht in der CSP in vercel.json).
  const SUP_MEDIEN = (window.CF_CONFIG && window.CF_CONFIG.publicMediaBase) || '';
  const SUP = SUP_MEDIEN ? new URL(SUP_MEDIEN) : null;
  // „Post öffnen“ führt nur zum Dienst des Kanals. Der Link kommt ungeprüft aus den Planer-Dateien.
  const LINK_HOSTS = {
    instagram: ['instagram.com', 'www.instagram.com'],
    tiktok: ['tiktok.com', 'www.tiktok.com', 'm.tiktok.com', 'vm.tiktok.com', 'vt.tiktok.com'],
    youtube: ['youtube.com', 'www.youtube.com', 'm.youtube.com', 'youtu.be'],
    linkedin: ['linkedin.com', 'www.linkedin.com'],
  };
  const KANAL = { instagram: ['Instagram', 'IG'], tiktok: ['TikTok', 'TT'], youtube: ['YouTube', 'YT'], linkedin: ['LinkedIn', 'LI'] };
  const STATUS = { vorbereitet: 'vorbereitet', geplant: 'geplant', hochgeladen: 'hochgeladen', live: 'live', fehlgeschlagen: 'fehlgeschlagen', abgebrochen: 'abgebrochen', pausiert: 'pausiert', verpasst: 'verpasst', unbekannt: 'unklar' };
  const QUELLE = { 'instagram-planer': 'Instagram-Planer', 'youtube-queue': 'YouTube-Warteschlange', 'tiktok-plan': 'TikTok-Pläne', 'tiktok-entwurf': 'TikTok-Entwürfe', 'linkedin-autopilot': 'LinkedIn-Autopilot' };
  const SPALTEN = 'id,quelle,quell_id,kanal,konto,format,serie,titel,geplant_fuer,status,hinweis,link,vorschau,verschiebbar,sperrgrund';
  const ALT_MIN = 45;
  // Meldung, wenn sich ein Wunsch nicht mehr zurücknehmen lässt, je nach Status in der Datenbank
  const ZU_SPAET = {
    in_arbeit: 'Der Mac setzt es gerade um. Zurücknehmen geht nicht mehr.',
    erledigt: 'Zu spät: Der Mac hat es schon umgesetzt. Der Post ist verschoben.',
    fehler: 'Das Verschieben war schon fehlgeschlagen.',
    zurueckgenommen: 'War schon zurückgenommen. Der Post bleibt bei seinem Termin.',
  };
  const WTAGE = ['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'];

  /* ---------- Zustand ---------- */
  const z = {
    ansicht: window.matchMedia('(max-width: 760px)').matches ? 'tag' : 'woche',
    tag: '', // gewählter Tag als JJJJ-MM-TT (Berliner Kalendertag)
    f: { kanal: '', konto: '', serie: '', status: 'aktuell', q: '' },
    posts: [], ohne: [], stand: [], wuensche: new Map(), // post_id -> jüngster Wunsch (offen, in_arbeit oder Fehler)
    geladen: '', laedt: false, fehler: '', fehlt: '', detail: null, voll: null, ich: { id: '' },
  };
  const signiert = new Map(); // Pfad im Bucket -> { url, bis }
  let taktung = null, ziehId = null, toastZeit = null;

  /* ---------- Helfer ---------- */
  const $ = (s) => document.querySelector(s);
  const h = (s) => (s == null ? '' : String(s)).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  function einsetzen(el, html) {
    const doc = new DOMParser().parseFromString(`<body>${html}</body>`, 'text/html');
    el.replaceChildren(...doc.body.childNodes);
  }
  function melde(text, aktion) {
    const t = $('#toast'); clearTimeout(toastZeit);
    einsetzen(t, h(text) + (aktion ? ` <button class="toastknopf">${h(aktion.text)}</button>` : ''));
    if (aktion) t.querySelector('button').onclick = () => { t.classList.remove('on'); aktion.fn(); };
    t.classList.add('on');
    toastZeit = setTimeout(() => t.classList.remove('on'), aktion ? 9000 : 4500);
  }
  // Zeit: Berliner Kalendertage als Schlüssel JJJJ-MM-TT, Zeitpunkte als Millisekunden
  const F = new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' });
  const teile = (ms) => F.formatToParts(new Date(ms)).reduce((o, p) => (o[p.type] = p.value, o), {});
  const offset = (ms) => { const t = teile(ms); return (Date.UTC(+t.year, +t.month - 1, +t.day, +t.hour, +t.minute, +t.second) - Math.floor(ms / 1000) * 1000) / 60000; };
  const tagKey = (ms) => { const t = teile(ms); return `${t.year}-${t.month}-${t.day}`; };
  const uhr = (ms) => { const t = teile(ms); return `${t.hour}:${t.minute}`; };
  const utcTag = (key) => { const [y, m, d] = key.split('-').map(Number); return Date.UTC(y, m - 1, d, 12); };
  const keyPlus = (key, n) => new Date(utcTag(key) + n * 86400000).toISOString().slice(0, 10);
  const wtag = (key) => (new Date(utcTag(key)).getUTCDay() + 6) % 7; // 0 = Montag
  const montag = (key) => keyPlus(key, -wtag(key));
  const raster = (key) => { const s = montag(key.slice(0, 8) + '01'); return Array.from({ length: 42 }, (_, i) => keyPlus(s, i)); };
  // Berliner Tag und Uhrzeit als Zeitpunkt (zweimal gerechnet wegen der Zeitumstellung)
  function ausBerlin(key, hhmm) {
    const [y, m, d] = key.split('-').map(Number), [st, mi] = (hhmm || '00:00').split(':').map(Number);
    const utc = Date.UTC(y, m - 1, d, st, mi);
    return utc - offset(utc - offset(utc) * 60000) * 60000;
  }
  const dfmt = (opt) => new Intl.DateTimeFormat('de-DE', { timeZone: 'UTC', ...opt });
  const tagLang = (key) => dfmt({ weekday: 'long', day: 'numeric', month: 'long' }).format(utcTag(key));
  const tagKurz = (key) => dfmt({ day: '2-digit', month: '2-digit' }).format(utcTag(key));
  const zeitLang = (ms) => `${tagLang(tagKey(ms))}, ${uhr(ms)} Uhr`;
  const heute = () => tagKey(Date.now());
  function vor(ms) {
    const min = Math.round((Date.now() - ms) / 60000);
    if (min < 1) return 'gerade eben';
    if (min < 60) return `vor ${min} Min.`;
    if (min < 48 * 60) return `vor ${Math.round(min / 60)} Std.`;
    return `vor ${Math.round(min / 1440)} Tagen`;
  }
  const kn = (k) => (KANAL[k] || [k, String(k).slice(0, 2).toUpperCase()]);
  // Fehler der Datenbank als Satz für Menschen. P0001 kommt aus den eigenen Prüfungen der Migrationen 0017 und 0018
  // (Obergrenze, nicht verschiebbar, Zeit zu nah). Dieser Text ist schon ein fertiger deutscher Satz und wird so gezeigt.
  function dbFehler(e, was) {
    const text = String(e?.message || '').trim();
    if (e?.code === 'P0001' && text) return /[.!?]$/.test(text) ? text : text + '.';
    if (e?.code === '42501') return `${was} ist für dieses Konto nicht erlaubt.`;
    return `${was} fehlgeschlagen${text ? ': ' + text : '.'}`;
  }

  /* ---------- Posts und Wünsche ---------- */
  const wunsch = (p) => z.wuensche.get(p.id);
  // Ein Wunsch läuft, solange er offen ist (wartet auf den Mac) oder in_arbeit (der Mac hat ihn belegt und setzt ihn um,
  // seit Migration 0018). Vor 0018 kommt in_arbeit nie vor.
  const laeuft = (w) => w?.status === 'offen' || w?.status === 'in_arbeit';
  const wirdVerschoben = (p) => laeuft(wunsch(p));
  // Angezeigte Zeit: bei laufendem Wunsch schon die neue
  const eff = (p) => (wirdVerschoben(p) ? Date.parse(wunsch(p).neue_zeit) : p.geplant_fuer ? Date.parse(p.geplant_fuer) : null);
  const fertig = (p) => ['live', 'abgebrochen'].includes(p.status);
  const ueberfaellig = (p) => ['geplant', 'vorbereitet'].includes(p.status) && p.geplant_fuer && Date.parse(p.geplant_fuer) < Date.now() - 30 * 60000 && !wirdVerschoben(p);
  const problem = (p) => ['fehlgeschlagen', 'verpasst'].includes(p.status) || ueberfaellig(p) || wunsch(p)?.status === 'fehler';
  function passt(p, ohne) {
    const f = z.f;
    if (ohne !== 'kanal' && f.kanal && p.kanal !== f.kanal) return false;
    if (f.konto && p.konto !== f.konto) return false;
    if (f.serie && p.serie !== f.serie) return false;
    if (f.q) { const t = `${p.titel} ${p.konto} ${p.serie} ${p.format} ${p.quell_id}`.toLowerCase(); if (!f.q.toLowerCase().split(/\s+/).every((w) => t.includes(w))) return false; }
    if (ohne === 'status') return true;
    if (f.status === 'aktuell') return p.status !== 'abgebrochen';
    if (f.status === 'offen') return !fertig(p);
    if (f.status === 'probleme') return problem(p);
    if (f.status === 'alle') return true;
    return p.status === f.status;
  }
  const mitZeit = (liste) => liste.map((p) => { const t = eff(p); return t == null ? null : { p, t, k: tagKey(t) }; }).filter(Boolean).sort((a, b) => a.t - b.t);
  function bereich() { // Tage der aktuellen Ansicht
    if (z.ansicht === 'tag') return [z.tag];
    if (z.ansicht === 'woche') return Array.from({ length: 7 }, (_, i) => keyPlus(montag(z.tag), i));
    return raster(z.tag).filter((k) => k.slice(0, 7) === z.tag.slice(0, 7));
  }
  const finde = (id) => z.posts.concat(z.ohne).find((p) => p.id === id);

  /* ---------- Laden ---------- */
  async function seiten(bau) { // PostgREST liefert höchstens 1000 Zeilen je Anfrage
    const aus = [];
    for (let von = 0; ; von += 1000) {
      const { data, error } = await bau().range(von, von + 999);
      if (error) throw error;
      aus.push(...data); if (data.length < 1000) break;
    }
    return aus;
  }
  async function laden(still) {
    if (z.laedt) return;
    z.laedt = true; z.fehler = ''; if (!still) zeichnen();
    const r = raster(z.tag), von = new Date(ausBerlin(r[0])).toISOString(), bis = new Date(ausBerlin(keyPlus(r[41], 1))).toISOString();
    try {
      const [posts, ohne, stand] = await Promise.all([
        seiten(() => sb.from('content_posts').select(SPALTEN).eq('aktiv', true).gte('geplant_fuer', von).lt('geplant_fuer', bis).order('geplant_fuer').order('id')),
        seiten(() => sb.from('content_posts').select(SPALTEN).eq('aktiv', true).is('geplant_fuer', null).not('status', 'in', '(live,abgebrochen)').order('id')),
        sb.from('sync_status').select('quelle,zuletzt,ergebnis').like('quelle', 'inhalte:%'),
      ]);
      z.posts = posts; z.ohne = ohne; z.stand = stand.error ? [] : stand.data || []; z.geladen = r[0]; z.fehlt = '';
      await wuenscheLaden();
    } catch (e) {
      const t = `${e.code || ''} ${e.message || e}`;
      if (/PGRST205|42P01/.test(t)) z.fehlt = '0016'; else if (/42703|PGRST204|vorschau|verschiebbar/.test(t)) z.fehlt = '0017';
      else z.fehler = 'Laden fehlgeschlagen: ' + (e.message || e);
    } finally { z.laedt = false; zeichnen(); if (z.detail) detailZeichnen(); }
  }
  // Laufende Wünsche (offen, in_arbeit) und Fehlschläge der letzten 24 Stunden. Posts außerhalb des geladenen Zeitraums kommen mit.
  async function wuenscheLaden() {
    const seit = new Date(Date.now() - 86400000).toISOString();
    const { data, error } = await sb.from('content_wuensche').select(`id,post_id,neue_zeit,alte_zeit,status,ergebnis,von_name,created_at,content_posts(${SPALTEN})`)
      .or(`status.eq.offen,status.eq.in_arbeit,and(status.eq.fehler,created_at.gte.${seit})`).order('created_at');
    if (error) { if (/PGRST205|42P01/.test(`${error.code} ${error.message}`)) z.fehlt = '0017'; return; }
    const neu = new Map();
    for (const w of data) {
      neu.set(w.post_id, w); // der jüngste je Post gewinnt
      if (w.content_posts && !z.posts.some((p) => p.id === w.post_id) && !z.ohne.some((p) => p.id === w.post_id)) z.posts.push(w.content_posts);
    }
    z.wuensche = neu;
    takt();
  }
  // Solange Wünsche laufen, alle 20 Sekunden nachsehen, ob der Mac sie belegt oder umgesetzt hat
  function takt() {
    const offen = [...z.wuensche.values()].some(laeuft);
    if (offen && !taktung) taktung = setInterval(nachsehen, 20000);
    if (!offen && taktung) { clearInterval(taktung); taktung = null; }
  }
  async function nachsehen() {
    if (document.hidden) return;
    const offen = [...z.wuensche.values()].filter(laeuft);
    if (!offen.length) return takt();
    const { data, error } = await sb.from('content_wuensche').select('id,post_id,status,ergebnis').in('id', offen.map((w) => w.id));
    if (error) return;
    const fertigGeworden = data.filter((w) => !laeuft(w));
    // Wechsel zwischen offen und in_arbeit gleich übernehmen: Bei in_arbeit darf „Zurücknehmen“ nicht mehr angeboten werden
    for (const w of data) { const alt = z.wuensche.get(w.post_id); if (alt && alt.id === w.id) { alt.ergebnis = w.ergebnis; if (laeuft(w)) alt.status = w.status; } }
    if (!fertigGeworden.length) { const p = z.detail && finde(z.detail); if (p) teileZeichnen(p); return; }
    for (const w of fertigGeworden) melde(w.status === 'erledigt' ? w.ergebnis || 'Verschoben.' : 'Verschieben fehlgeschlagen: ' + w.ergebnis);
    await laden(true);
  }

  /* ---------- Signierte Adressen für Vorschaubilder ---------- */
  async function signiere(pfade) {
    const offen = [...new Set(pfade)].filter((p) => p && !/^https?:/.test(p) && !((signiert.get(p)?.bis || 0) > Date.now() + 120000));
    for (let i = 0; i < offen.length; i += 100) {
      const { data } = await sb.storage.from(BUCKET).createSignedUrls(offen.slice(i, i + 100), 3600);
      for (const d of data || []) if (d.signedUrl) signiert.set(d.path, { url: d.signedUrl, bis: Date.now() + 3500000 });
      bilderSetzen();
    }
  }
  function bilderSetzen() {
    document.querySelectorAll('img[data-v]').forEach((img) => { const s = signiert.get(img.dataset.v); if (s && img.getAttribute('src') !== s.url) img.src = s.url; });
  }
  // Öffentliche Adresse nur aus dem Ordner SUP_MEDIEN. Der Browser löst „..“ und %2e%2e im Pfad auf, deshalb zählt der
  // aufgelöste Pfad und nicht der Anfang des Textes. %2f und Backslash fallen ganz weg, ein Server könnte sie als
  // Schrägstrich lesen. Zurück kommt die Adresse so, wie sie geprüft wurde.
  function oeffentlich(p) {
    if (/%2f|%5c|\\/i.test(p)) return '';
    let u; try { u = new URL(p); } catch (e) { return ''; }
    return SUP && u.origin === SUP.origin && !u.username && !u.password && u.pathname.startsWith(SUP.pathname) ? u.href : '';
  }
  const adresse = (p) => (!p || typeof p !== 'string' ? '' : /^https?:/.test(p) ? oeffentlich(p) : signiert.get(p)?.url || '');
  // Link zum veröffentlichten Post: nur https und nur ein Host des eigenen Kanals, sonst gibt es keinen Knopf
  function postLink(p) {
    const hosts = LINK_HOSTS[p.kanal];
    let u; try { u = new URL(p.link); } catch (e) { return ''; }
    return u.protocol === 'https:' && !u.username && !u.password && Array.isArray(hosts) && hosts.includes(u.host) ? u.href : '';
  }

  /* ---------- Bausteine ---------- */
  function statusHTML(p) {
    const w = wunsch(p);
    if (laeuft(w)) return '<span class="st st-wunsch">wird verschoben</span>';
    if (w?.status === 'fehler') return '<span class="st st-problem">! nicht verschoben</span>';
    if (ueberfaellig(p)) return '<span class="st st-problem">! überfällig</span>';
    const prob = ['fehlgeschlagen', 'verpasst'].includes(p.status);
    return `<span class="st st-${h(p.status)} ${prob ? 'st-problem' : ''}">${prob ? '! ' : p.status === 'live' ? '✓ ' : ''}${h(STATUS[p.status] || p.status)}</span>`;
  }
  function bildHTML(p, w, ho) {
    const s = signiert.get(p.vorschau);
    return p.vorschau
      ? `<span class="kv"><img data-v="${h(p.vorschau)}" ${s ? `src="${h(s.url)}"` : ''} alt="" width="${w}" height="${ho}" loading="lazy" decoding="async"></span>`
      : `<span class="kv kv-leer" aria-hidden="true">${h(kn(p.kanal)[1])}</span>`;
  }
  function karteHTML(e, gross) {
    const p = e.p, k = kn(p.kanal), zeit = e.t ? uhr(e.t) : '–';
    return `<div class="karte k-${h(p.kanal)} ${fertig(p) ? 'erledigt' : ''} ${problem(p) ? 'problem' : ''} ${wirdVerschoben(p) ? 'wunsch' : ''} ${gross ? 'gross' : ''} ${z.detail === p.id ? 'gewaehlt' : ''}"
      role="button" tabindex="0" data-id="${p.id}" ${p.verschiebbar && e.t ? 'draggable="true"' : ''}
      aria-label="${h(`${e.t ? zeit + ' Uhr' : 'Ohne Termin'}, ${k[0]} ${p.konto}, ${p.format}: ${p.titel}`)}">
      ${bildHTML(p, gross ? 54 : 40, gross ? 96 : 71)}
      <span class="kz">${zeit}</span>
      <span class="kk"><b>${h(k[1])}</b> ${h(p.konto)}</span>
      <span class="kt">${h(p.titel) || '<i>ohne Text</i>'}</span>
      <span class="km">${h([p.format, p.serie].filter(Boolean).join(' · '))}</span>
      ${statusHTML(p)}
    </div>`;
  }
  const kanalZahlen = (liste) => Object.entries(liste.reduce((o, e) => (o[e.p.kanal] = (o[e.p.kanal] || 0) + 1, o), {}))
    .sort((a, b) => b[1] - a[1]).map(([k, n]) => `<span class="kzahl k-${h(k)}"><b>${h(kn(k)[1])}</b> ${n}</span>`).join('');
  function balken(liste) {
    if (!liste.length) return '';
    const je = liste.reduce((o, e) => (o[e.p.kanal] = (o[e.p.kanal] || 0) + 1, o), {});
    return `<span class="balken" aria-hidden="true">${Object.keys(KANAL).filter((k) => je[k]).map((k) => `<i class="k-${k}" style="flex:${je[k]}"></i>`).join('')}</span>`;
  }

  /* ---------- Kopf: Titel, Filter, Stand ---------- */
  function kopfZeichnen(alle) {
    const b = bereich();
    const gleicherMonat = b[0].slice(5, 7) === b[b.length - 1].slice(5, 7);
    const titel = z.ansicht === 'tag' ? tagLang(z.tag)
      : z.ansicht === 'monat' ? dfmt({ month: 'long', year: 'numeric' }).format(utcTag(z.tag))
      : `${gleicherMonat ? +b[0].slice(8) + '.' : dfmt({ day: 'numeric', month: 'long' }).format(utcTag(b[0]))} bis ${dfmt({ day: 'numeric', month: 'long' }).format(utcTag(b[6]))}`;
    $('#titel').textContent = titel;
    document.title = `Content · ${titel}`;
    document.querySelectorAll('#ansichten button').forEach((x) => { const an = x.dataset.a === z.ansicht; x.classList.toggle('on', an); x.setAttribute('aria-pressed', an); });
    // Filter: Zahlen beziehen sich auf die Tage der Ansicht
    const fuerKanal = alle.filter((e) => b.includes(e.k) && passt(e.p, 'kanal'));
    const werte = (feld) => [...new Set(z.posts.concat(z.ohne).map((p) => p[feld]).filter(Boolean))].sort((x, y) => x.localeCompare(y, 'de'));
    const wahl = (feld, liste, name) => `<label class="wahl"><span class="lbl">${name}</span><select data-f="${feld}"><option value="">alle</option>${liste.map((v) => `<option value="${h(v)}" ${z.f[feld] === v ? 'selected' : ''}>${h(v)}</option>`).join('')}</select></label>`;
    const stati = [['aktuell', 'ohne Abgebrochene'], ['offen', 'nur Offene'], ['probleme', 'Probleme'], ['alle', 'alles'], ...Object.entries(STATUS)];
    const aktiv = z.f.kanal || z.f.konto || z.f.serie || z.f.q || z.f.status !== 'aktuell';
    einsetzen($('#filter'), `
      <div class="chips" role="group" aria-label="Kanal">
        <button class="chip ${z.f.kanal ? '' : 'on'}" data-k="" aria-pressed="${!z.f.kanal}">Alle <b>${fuerKanal.length}</b></button>
        ${Object.keys(KANAL).map((k) => `<button class="chip k-${k} ${z.f.kanal === k ? 'on' : ''}" data-k="${k}" aria-pressed="${z.f.kanal === k}"><i></i>${KANAL[k][0]} <b>${fuerKanal.filter((e) => e.p.kanal === k).length}</b></button>`).join('')}
      </div>
      ${wahl('konto', werte('konto'), 'Konto')}${wahl('serie', werte('serie'), 'Serie')}
      <label class="wahl"><span class="lbl">Status</span><select data-f="status">${stati.map(([v, n]) => `<option value="${v}" ${z.f.status === v ? 'selected' : ''}>${h(n)}</option>`).join('')}</select></label>
      ${aktiv ? '<button class="link" id="filterweg">Filter zurücksetzen</button>' : ''}`);
    // Stand je Quelle
    const zeilen = Object.keys(QUELLE).map((q) => {
      const s = z.stand.find((x) => x.quelle === 'inhalte:' + q);
      const alt = !s || !s.zuletzt || Date.now() - Date.parse(s.zuletzt) > ALT_MIN * 60000 || /^Fehler/.test(s.ergebnis || '');
      return { alt, da: !!s, zuletzt: Date.parse(s?.zuletzt) || 0, html: `<div class="${alt ? 'alt' : ''}"><b>${h(QUELLE[q])}</b> ${s && s.zuletzt ? vor(Date.parse(s.zuletzt)) : 'noch nie gelesen'}<small>${h(s?.ergebnis || '')}</small></div>` };
    });
    // Beim Alter des Abgleichs zählen nur die bekannten Quellen. Die Zeile inhalte:stopp ist keine Quelle, sondern die
    // Notbremse: Solange sie einen Text hat, setzt der Mac keine Wünsche um. Das steht im Kopf als Text, nicht nur als Farbe.
    const juengste = Math.max(0, ...zeilen.map((x) => x.zuletzt));
    const alt = zeilen.some((x) => x.alt);
    const bremse = z.stand.find((s) => s.quelle === 'inhalte:stopp'), roh = String(bremse?.ergebnis || '').trim(), stopp = roh.length > 300 ? roh.slice(0, 300) + ' …' : roh;
    $('#stand').classList.toggle('alt', alt || !!stopp);
    $('#standtext').textContent = (stopp ? 'Verschieben ist angehalten · ' : '') + (!zeilen.some((x) => x.da) ? 'Abgleich läuft noch nicht' : alt ? 'Abgleich hängt' : `Stand ${vor(juengste)}`);
    // Der Hinweis wird vorgelesen (role=status). Deshalb nur anfassen, wenn sich der Text ändert, nicht bei jedem Zeichnen.
    const hin = $('#angehalten');
    if (hin && hin.dataset.text !== stopp) {
      hin.dataset.text = stopp; hin.hidden = !stopp;
      einsetzen(hin, stopp ? `<b>Verschieben ist angehalten:</b> ${h(stopp)}${/[.!?…]$/.test(stopp) ? '' : '.'} <span>Wünsche warten, bis die Notbremse gelöst ist.</span>` : '');
    }
    einsetzen($('#standliste'), (stopp ? `<div class="alt"><b>Notbremse</b> gesetzt${bremse.zuletzt ? ' ' + vor(Date.parse(bremse.zuletzt)) : ''}<small>${h(stopp)}</small></div>` : '')
      + zeilen.map((x) => x.html).join('') + '<p>Der Abgleich läuft auf dem Sync-Rechner. Ist er aus, bleibt der Stand stehen und Verschieben wartet.</p>');
  }

  /* ---------- Ansichten ---------- */
  function zahlenHTML(alle, sicht) {
    const b = bereich(), hk = heute(), jetzt = Date.now();
    const heuteNoch = alle.filter((e) => e.k === hk && e.t > jetzt && !fertig(e.p) && passt(e.p, 'status')).length;
    const probleme = alle.filter((e) => problem(e.p) && passt(e.p, 'status')).length;
    const offeneW = [...z.wuensche.values()].filter(laeuft).length;
    const wort = z.ansicht === 'tag' ? 'an diesem Tag' : z.ansicht === 'woche' ? 'in dieser Woche' : 'in diesem Monat';
    return `<div class="zahlen">
      <div><b>${sicht.filter((e) => b.includes(e.k)).length}</b><span>Posts ${wort}</span></div>
      <div><b>${heuteNoch}</b><span>heute noch</span></div>
      <button class="${probleme ? 'warn' : ''} ${z.f.status === 'probleme' ? 'on' : ''}" id="nurprobleme" aria-pressed="${z.f.status === 'probleme'}" ${probleme || z.f.status === 'probleme' ? '' : 'disabled'}><b>${probleme}</b><span>${z.f.status === 'probleme' ? 'Probleme, wieder alles zeigen' : probleme ? 'Probleme anzeigen' : 'Probleme'}</span></button>
      ${offeneW ? `<div><b>${offeneW}</b><span>wird verschoben, wartet auf den Mac</span></div>` : ''}
    </div>`;
  }
  function wocheHTML(sicht) {
    const hk = heute();
    return `<div class="woche">${bereich().map((k) => {
      const l = sicht.filter((e) => e.k === k);
      return `<section class="spalte ${k === hk ? 'heute' : ''} ${k < hk ? 'vorbei' : ''}" data-drop="${k}" aria-label="${h(tagLang(k))}">
        <header><button class="taglink" data-tag="${k}" title="Diesen Tag öffnen"><span>${WTAGE[wtag(k)]}</span> ${tagKurz(k)}</button><span class="anz">${l.length}</span>${balken(l)}</header>
        <div class="karten">${l.length ? l.map((e) => karteHTML(e)).join('') : '<p class="nichts">nichts geplant</p>'}</div>
      </section>`;
    }).join('')}</div>`;
  }
  function miniHTML(alle) {
    const hk = heute(), monat = z.tag.slice(0, 7);
    const zahl = alle.reduce((o, e) => (passt(e.p) ? (o[e.k] = (o[e.k] || 0) + 1, o) : o), {});
    return `<div class="minikal" role="group" aria-label="Kalender">
      <div class="minikopf">${h(dfmt({ month: 'long', year: 'numeric' }).format(utcTag(z.tag)))}</div>
      ${WTAGE.map((w) => `<span class="mw">${w}</span>`).join('')}
      ${raster(z.tag).map((k) => `<button class="mt ${k === z.tag ? 'on' : ''} ${k === hk ? 'heute' : ''} ${k.slice(0, 7) === monat ? '' : 'aus'}" data-tag="${k}" data-drop="${k}" aria-label="${h(tagLang(k))}, ${zahl[k] || 0} Posts" ${k === z.tag ? 'aria-current="date"' : ''}><span>${+k.slice(8)}</span><small>${zahl[k] || ''}</small></button>`).join('')}
    </div>`;
  }
  function tagHTML(alle, sicht) {
    const l = sicht.filter((e) => e.k === z.tag);
    const stunden = [...new Set(l.map((e) => uhr(e.t).slice(0, 2)))];
    const woche = Array.from({ length: 7 }, (_, i) => keyPlus(montag(z.tag), i)), hk = heute();
    return `<div class="tagansicht">
      <aside class="rand">${miniHTML(alle)}
        <div class="tagzahlen"><span class="lbl">An diesem Tag</span>${kanalZahlen(l) || '<span class="leer">nichts</span>'}</div>
        <p class="tipp">Post auf einen Tag im Kalender ziehen, um ihn zu verschieben. Die Uhrzeit bleibt.</p>
      </aside>
      <section class="liste" data-drop="${z.tag}" aria-label="${h(tagLang(z.tag))}">
        <div class="streifen" role="group" aria-label="Tage dieser Woche">${woche.map((k) => `<button class="${k === z.tag ? 'on' : ''} ${k === hk ? 'heute' : ''}" data-tag="${k}" data-drop="${k}" aria-label="${h(tagLang(k))}"><span>${WTAGE[wtag(k)]}</span><b>${+k.slice(8)}</b><small>${sicht.filter((e) => e.k === k).length}</small></button>`).join('')}</div>
        ${l.length ? stunden.map((s) => { const g = l.filter((e) => uhr(e.t).slice(0, 2) === s); return `<h2 class="stunde">${s} Uhr <span>${g.length}</span></h2>${g.map((e) => karteHTML(e, true)).join('')}`; }).join('')
    : `<div class="leerzustand"><p><b>An diesem Tag ist ${z.f.status === 'aktuell' || z.f.status === 'alle' ? 'nichts geplant' : 'nichts mit diesem Filter'}.</b></p><p>Wechsle den Tag im Kalender, oder ziehe einen Post aus einem anderen Tag hierher.</p></div>`}
      </section>
    </div>`;
  }
  function monatHTML(sicht) {
    const hk = heute(), monat = z.tag.slice(0, 7);
    return `<div class="monat">${WTAGE.map((w) => `<span class="mw">${w}</span>`).join('')}${raster(z.tag).map((k) => {
      const l = sicht.filter((e) => e.k === k), prob = l.filter((e) => problem(e.p)).length;
      return `<button class="mzelle ${k === hk ? 'heute' : ''} ${k.slice(0, 7) === monat ? '' : 'aus'} ${k < hk ? 'vorbei' : ''}" data-tag="${k}" data-drop="${k}" aria-label="${h(tagLang(k))}, ${l.length} Posts${prob ? `, ${prob} Probleme` : ''}">
        <span class="mdatum">${+k.slice(8)}${+k.slice(8) === 1 ? '. ' + h(dfmt({ month: 'short' }).format(utcTag(k))) : ''}</span>
        ${l.length ? `<b class="mzahl">${l.length}</b>${balken(l)}<span class="mkanaele">${kanalZahlen(l)}</span>` : ''}
        ${prob ? `<span class="st st-problem">! ${prob}</span>` : ''}
      </button>`;
    }).join('')}</div>`;
  }

  function zeichnen() {
    const main = $('#main');
    if (z.fehlt) {
      // Immer bis 0018 und seinem Selbsttest: 0016 oder 0017 allein nähmen die Härtung aus 0018 wieder zurück
      const dateien = (z.fehlt === '0016' ? ['0016_content.sql'] : []).concat('0017_content_medien.sql', '0018_content_haertung.sql', '0018_selbsttest.sql');
      einsetzen(main, `<div class="leerzustand"><p><b>Die Content-Seite braucht noch einen Schritt in der Datenbank.</b></p>
        <p>Im Supabase SQL-Editor diese Dateien aus <code>supabase/migrations/</code> ausführen, genau in dieser Reihenfolge:</p>
        <ol>${dateien.map((d) => `<li><code>${d}</code></li>`).join('')}</ol>
        <p>Nach 0017 folgt immer 0018 mit seinem Selbsttest (er endet mit „ALLE PRUEFUNGEN BESTANDEN“). Ohne 0018 fehlt der Schutz beim Verschieben.</p>
        <p>Ohne diese Tabellen bleibt der Mac-Planer leer. Danach hier neu laden.</p></div>`);
      return;
    }
    const alle = mitZeit(z.posts);
    const sicht = alle.filter((e) => passt(e.p));
    kopfZeichnen(alle);
    const ohne = z.ohne.filter((p) => passt(p));
    const koerper = !z.geladen ? (z.fehler ? '' : '<div class="geruest" aria-busy="true" aria-label="lädt"><i></i><i></i><i></i><i></i><i></i><i></i><i></i></div>')
      : z.ansicht === 'woche' ? wocheHTML(sicht) : z.ansicht === 'tag' ? tagHTML(alle, sicht) : monatHTML(sicht);
    einsetzen(main, `${z.fehler ? `<div class="fehler" role="alert">${h(z.fehler)} <button class="link" id="nochmal">Erneut versuchen</button></div>` : ''}
      ${z.geladen ? zahlenHTML(alle, sicht) : ''}${koerper}
      ${z.geladen && ohne.length && z.ansicht !== 'monat' ? `<details class="ohnetermin"><summary>Ohne Termin (${ohne.length})</summary><div class="karten breit">${ohne.map((p) => karteHTML({ p, t: 0 }, true)).join('')}</div></details>` : ''}`);
    const tage = bereich();
    signiere(sicht.filter((e) => tage.includes(e.k)).map((e) => e.p.vorschau).concat(ohne.map((p) => p.vorschau))).catch(() => {});
    hashSchreiben();
  }

  /* ---------- Detail ---------- */
  async function detailOeffnen(id) {
    const leicht = finde(id);
    if (!leicht) return;
    z.detail = id; z.voll = null;
    document.querySelectorAll('.karte.gewaehlt').forEach((k) => k.classList.remove('gewaehlt'));
    document.querySelectorAll(`.karte[data-id="${id}"]`).forEach((k) => k.classList.add('gewaehlt'));
    $('#detail').hidden = false; document.body.classList.add('detail-an');
    detailZeichnen();
    $('#detail .zu')?.focus();
    hashSchreiben();
    const { data } = await sb.from('content_posts').select('id,caption,video,bilder,dauer_s,datei,zuletzt_gesehen').eq('id', id).maybeSingle();
    if (z.detail !== id) return;
    z.voll = data || {};
    await signiere([leicht.vorschau, z.voll.video, ...(Array.isArray(z.voll.bilder) ? z.voll.bilder : [])]).catch(() => {});
    if (z.detail === id) detailZeichnen();
  }
  function detailSchliessen() {
    const id = z.detail; z.detail = null; z.voll = null;
    const v = $('#detail video'); if (v) v.pause();
    $('#detail').hidden = true; document.body.classList.remove('detail-an');
    $('#detail').replaceChildren();
    const k = document.querySelector(`.karte[data-id="${id}"]`); if (k) { k.classList.remove('gewaehlt'); k.focus(); }
    hashSchreiben();
  }
  // Teile des Details, die am Wunsch hängen: Termin mit Status und der Abschnitt „Verschieben“. Ändert sich nur der
  // Wunsch, werden nur sie ersetzt. So läuft ein Video im Detail weiter, und Text, Eingaben und Rollstand bleiben stehen.
  const TEILE = {
    dtermin(p) {
      const t = eff(p);
      return `<h2>${t != null ? h(zeitLang(t)) : 'Ohne Termin'}</h2>
        <p class="dstatus">${statusHTML(p)} <span>${h([p.format, p.serie].filter(Boolean).join(' · '))}</span></p>`;
    },
    dschieben(p) {
      const w = wunsch(p), t = eff(p), kann = p.verschiebbar && t != null;
      // Bei in_arbeit gibt es kein „Zurücknehmen“ mehr: Der Mac ändert den Termin schon in der Quelle
      return laeuft(w)
        ? `<div class="hinweis wartet"><b>Wird verschoben auf ${h(zeitLang(Date.parse(w.neue_zeit)))}.</b><p>${w.status === 'in_arbeit' ? 'Wird gerade umgesetzt. Der Mac ändert den Termin in der Quelle, zurücknehmen geht nicht mehr.' : h(w.ergebnis || 'Wartet auf den Mac. Das dauert bis zu zwei Minuten.')}</p><p class="klein">Vorher: ${w.alte_zeit ? h(zeitLang(Date.parse(w.alte_zeit))) : 'ohne Termin'}</p>${w.status === 'offen' ? '<button class="tbtn mini" data-d="zurueck">Zurücknehmen</button>' : ''}</div>`
        : `${w?.status === 'fehler' ? `<div class="hinweis problem"><b>Verschieben auf ${h(zeitLang(Date.parse(w.neue_zeit)))} hat nicht geklappt.</b><p>${h(w.ergebnis)}</p><button class="tbtn mini" data-d="ausblenden">Verstanden</button></div>` : ''}
        ${kann ? `<form class="schieben" id="schieben">
          <label><span class="lbl">Tag</span><input type="date" name="tag" value="${tagKey(t)}" min="${heute()}" required></label>
          <label><span class="lbl">Uhrzeit (Berlin)</span><input type="time" name="zeit" value="${uhr(t)}" required></label>
          <button class="tbtn accent" type="submit">Verschieben</button>
          <div class="schnell"><button type="button" class="chip" data-plus="-1">1 Tag früher</button><button type="button" class="chip" data-plus="1">1 Tag später</button><button type="button" class="chip" data-plus="7">1 Woche später</button></div>
        </form>` : `<p class="gesperrt">Lässt sich hier nicht verschieben${p.sperrgrund ? ': ' + h(p.sperrgrund) : ''}.</p>`}`;
    },
  };
  let teilStand = {}; // zuletzt gezeichneter Inhalt je Teil, damit nur ersetzt wird, was sich geändert hat
  function teileZeichnen(p) {
    for (const id of Object.keys(TEILE)) {
      const el = document.getElementById(id), html = TEILE[id](p);
      if (el && teilStand[id] !== html) { einsetzen(el, html); teilStand[id] = html; }
    }
  }
  function detailZeichnen() {
    const p = finde(z.detail);
    if (!p) return detailSchliessen();
    // Läuft gerade ein Video, bleibt es stehen. Termin, Status und der Kasten zum Verschieben folgen trotzdem dem Wunsch.
    const alt = $('#detail video');
    if (alt && !alt.paused && z.voll) return teileZeichnen(p);
    const v = z.voll, k = kn(p.kanal), link = postLink(p);
    const bilder = v && Array.isArray(v.bilder) ? v.bilder.map(adresse).filter(Boolean) : [];
    const video = v ? adresse(v.video) : '';
    const poster = signiert.get(p.vorschau)?.url || '';
    const medien = !v ? '<div class="dmedien leer"><p>lädt …</p></div>'
      : video ? `<div class="dmedien"><video controls playsinline preload="metadata" ${poster ? `poster="${h(poster)}"` : ''} src="${h(video)}"></video></div>`
      : bilder.length ? `<div class="dmedien bilder" tabindex="0" aria-label="${bilder.length} Bilder, seitlich blättern">${bilder.map((b, i) => `<img src="${h(b)}" alt="Bild ${i + 1} von ${bilder.length}" loading="lazy">`).join('')}</div>`
      : `<div class="dmedien leer">${poster ? `<img src="${h(poster)}" alt="">` : ''}<p>${p.kanal === 'linkedin' ? 'Textpost ohne Medien.' : fertig(p) ? 'Veröffentlicht. Das Video liegt beim Dienst.' : v.datei ? 'Noch kein Vorschau-Video. Es wird für Posts der nächsten 7 Tage nach und nach vom Mac übertragen.' : 'Keine Mediendatei gefunden.'}</p></div>`;
    teilStand = { dtermin: TEILE.dtermin(p), dschieben: TEILE.dschieben(p) };
    einsetzen($('#detail'), `
      <div class="dkopf"><span class="kk"><b class="k-${h(p.kanal)}">${h(k[1])}</b> ${h(k[0])} · ${h(p.konto)}</span><button class="tbtn mini zu" aria-label="Detail schließen">Schließen</button></div>
      <div class="dinhalt">
        ${medien}
        <div class="dteil" id="dtermin">${teilStand.dtermin}</div>
        ${p.hinweis ? `<p class="dhinweis">${h(p.hinweis)}</p>` : ''}
        ${link ? `<p><a class="tbtn mini" href="${h(link)}" target="_blank" rel="noopener noreferrer">Post öffnen ↗</a></p>` : ''}
        <h3>Verschieben</h3><div class="dteil" id="dschieben">${teilStand.dschieben}</div>
        <h3>Text <button class="link" data-d="kopieren" ${v && v.caption ? '' : 'disabled'}>kopieren</button></h3>
        <div class="caption">${v ? h(v.caption) || '<i>kein Text</i>' : h(p.titel)}</div>
        <h3>Herkunft</h3>
        <dl><dt>Quelle</dt><dd>${h(QUELLE[p.quelle] || p.quelle)}</dd><dt>Kennung</dt><dd class="mono">${h(p.quell_id)}</dd>
          ${v && v.datei ? `<dt>Datei</dt><dd class="mono">${h(v.datei)}</dd>` : ''}${v && v.dauer_s ? `<dt>Länge</dt><dd>${Math.round(v.dauer_s)} Sekunden</dd>` : ''}
          ${v && v.zuletzt_gesehen ? `<dt>Zuletzt gelesen</dt><dd>${vor(Date.parse(v.zuletzt_gesehen))}</dd>` : ''}</dl>
      </div>`);
  }

  /* ---------- Verschieben ---------- */
  async function verschieben(p, neuMs) {
    if (!p.verschiebbar) return melde('Dieser Post lässt sich hier nicht verschieben' + (p.sperrgrund ? ': ' + p.sperrgrund : '.'));
    if (neuMs < Date.now() + 5 * 60000) return melde('Die neue Zeit muss mindestens 5 Minuten in der Zukunft liegen. Im Detail eine spätere Uhrzeit wählen.');
    if (eff(p) === neuMs) return;
    const alt = wunsch(p);
    if (alt?.status === 'in_arbeit') return melde('Der Mac setzt den letzten Wunsch gerade um. Danach lässt sich der Post neu verschieben.');
    if (alt?.status === 'offen') { const r = await sb.from('content_wuensche').update({ status: 'zurueckgenommen' }).eq('id', alt.id).eq('status', 'offen'); if (r.error) return melde(dbFehler(r.error, 'Verschieben')); }
    const { data, error } = await sb.from('content_wuensche').insert({ post_id: p.id, neue_zeit: new Date(neuMs).toISOString() }).select('id,post_id,neue_zeit,alte_zeit,status,ergebnis,von_name,created_at').single();
    if (error) {
      await wuenscheLaden();
      // 23505: Je Post gibt es nur einen laufenden Wunsch. Meist ließ sich der alte nicht mehr zurücknehmen, weil der Mac
      // ihn belegt hat. Oder jemand anderes hat den Post eben verschoben, dann steht dessen Wunsch jetzt im Detail.
      const da = wunsch(p)?.status;
      melde(error.code !== '23505' ? dbFehler(error, 'Verschieben')
        : da === 'in_arbeit' ? 'Für diesen Post läuft schon ein Wunsch, der Mac setzt ihn gerade um. Danach lässt sich der Post neu verschieben.'
        : da === 'offen' ? 'Für diesen Post läuft schon ein Wunsch. Er steht jetzt im Detail und lässt sich dort zurücknehmen.'
        : 'Für diesen Post lief eben noch ein Wunsch. Bitte noch einmal verschieben.');
      // P0001 heißt meist: Der Post hat sich seit dem Laden geändert (veröffentlicht, nicht mehr in der Quelle). Dann alles neu holen.
      if (error.code === 'P0001') return laden(true);
      zeichnen(); if (z.detail === p.id) detailZeichnen(); return;
    }
    z.wuensche.set(p.id, data); takt(); zeichnen(); if (z.detail === p.id) detailZeichnen();
    melde(`Wird verschoben auf ${zeitLang(neuMs)}.`, { text: 'Rückgängig', fn: () => zuruecknehmen(p) });
  }
  // Zurücknehmen geht nur, solange der Wunsch offen ist („Verstanden“ nur bei einem Fehlschlag). Kommt keine Zeile zurück,
  // war der Mac schneller. Dann sagt die Seite, was wirklich gilt, statt die Rücknahme zu bestätigen.
  async function zuruecknehmen(p, auchFehler) {
    const w = wunsch(p), soll = auchFehler ? 'fehler' : 'offen'; if (!w) return;
    if (w.status !== soll) { if (w.status === 'in_arbeit') melde(ZU_SPAET.in_arbeit); return; }
    const r = await sb.from('content_wuensche').update({ status: 'zurueckgenommen' }).eq('id', w.id).eq('status', soll).select('id');
    if (r.error) return melde(dbFehler(r.error, 'Zurücknehmen'));
    if (!r.data.length) {
      if (!auchFehler) {
        const { data: ist } = await sb.from('content_wuensche').select('status').eq('id', w.id).maybeSingle();
        melde(ZU_SPAET[ist?.status] || 'Zurücknehmen hat nicht geklappt. Der Stand wird neu geladen.');
      }
      return laden(true);
    }
    z.wuensche.delete(p.id); takt(); zeichnen(); if (z.detail === p.id) detailZeichnen();
    if (!auchFehler) melde('Zurückgenommen. Der Post bleibt bei seinem Termin.');
  }

  /* ---------- Adresse (Ansicht, Tag und Filter bleiben beim Neuladen) ---------- */
  const planerAktiv = () => document.body.dataset.ansicht === 'planer' || document.body.classList.contains('planer-an');
  function hashSchreiben() {
    if (!planerAktiv()) return;
    const q = new URLSearchParams({ a: z.ansicht, t: z.tag });
    for (const [k, v] of Object.entries(z.f)) if (v && !(k === 'status' && v === 'aktuell')) q.set(k, v);
    if (z.detail) q.set('p', z.detail);
    const neu = '#' + q.toString();
    if (location.hash !== neu) history.replaceState(null, '', neu);
  }
  function hashLesen() {
    const q = new URLSearchParams(location.hash.slice(1));
    if (['tag', 'woche', 'monat'].includes(q.get('a'))) z.ansicht = q.get('a');
    z.tag = /^\d{4}-\d\d-\d\d$/.test(q.get('t') || '') ? q.get('t') : heute();
    for (const k of Object.keys(z.f)) if (q.get(k)) z.f[k] = q.get(k).slice(0, 80);
    return Number(q.get('p')) || null;
  }

  /* ---------- Bedienung ---------- */
  function geheZu(key, ansicht) {
    z.tag = key; if (ansicht) z.ansicht = ansicht;
    if (raster(key)[0] !== z.geladen) laden(); else zeichnen();
  }
  const schritt = (r) => geheZu(z.ansicht === 'tag' ? keyPlus(z.tag, r) : z.ansicht === 'woche' ? keyPlus(z.tag, 7 * r)
    : new Date(Date.UTC(+z.tag.slice(0, 4), +z.tag.slice(5, 7) - 1 + r, 1, 12)).toISOString().slice(0, 10));

  function verdrahten() {
    $('#zurueck').onclick = () => schritt(-1);
    $('#weiter').onclick = () => schritt(1);
    $('#heute').onclick = () => geheZu(heute());
    $('#neuladen').onclick = () => laden();
    $('#ansichten').addEventListener('click', (e) => { const b = e.target.closest('button[data-a]'); if (b) { z.ansicht = b.dataset.a; zeichnen(); } });
    let tipp = null;
    $('#q').addEventListener('input', (e) => { if (!planerAktiv()) return; clearTimeout(tipp); tipp = setTimeout(() => { z.f.q = e.target.value.trim(); zeichnen(); }, 200); });
    $('#filter').addEventListener('click', (e) => {
      const c = e.target.closest('[data-k]'); if (c) { z.f.kanal = c.dataset.k; return zeichnen(); }
      if (e.target.id === 'filterweg') { z.f = { kanal: '', konto: '', serie: '', status: 'aktuell', q: '' }; $('#q').value = ''; zeichnen(); }
    });
    $('#filter').addEventListener('change', (e) => { const s = e.target.closest('select[data-f]'); if (s) { z.f[s.dataset.f] = s.value; zeichnen(); } });

    const main = $('#main');
    main.addEventListener('click', (e) => {
      const karte = e.target.closest('.karte'); if (karte) return detailOeffnen(+karte.dataset.id);
      const tag = e.target.closest('[data-tag]'); if (tag) return geheZu(tag.dataset.tag, 'tag');
      if (e.target.closest('#nurprobleme')) { z.f.status = z.f.status === 'probleme' ? 'aktuell' : 'probleme'; return zeichnen(); }
      if (e.target.id === 'nochmal') laden();
    });
    main.addEventListener('keydown', (e) => {
      const karte = e.target.closest('.karte');
      if (karte && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); detailOeffnen(+karte.dataset.id); }
    });
    // Ziehen: Karte auf einen Tag. Die Uhrzeit bleibt, der Tag wechselt. Ohne Maus geht dasselbe im Detail.
    main.addEventListener('dragstart', (e) => {
      const karte = e.target.closest('.karte[draggable="true"]'); if (!karte) return;
      ziehId = +karte.dataset.id; e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', String(ziehId));
      karte.classList.add('zieht'); document.body.classList.add('zieht-an');
    });
    main.addEventListener('dragend', () => { ziehId = null; document.body.classList.remove('zieht-an'); document.querySelectorAll('.zieht,.dropziel').forEach((x) => x.classList.remove('zieht', 'dropziel')); });
    main.addEventListener('dragover', (e) => {
      const ziel = e.target.closest('[data-drop]'); if (!ziel || ziehId == null) return;
      e.preventDefault(); e.dataTransfer.dropEffect = 'move';
      document.querySelectorAll('.dropziel').forEach((x) => x !== ziel && x.classList.remove('dropziel')); ziel.classList.add('dropziel');
    });
    main.addEventListener('drop', (e) => {
      const ziel = e.target.closest('[data-drop]'); if (!ziel || ziehId == null) return;
      e.preventDefault();
      const p = finde(ziehId), t = p && eff(p);
      if (!p || t == null || tagKey(t) === ziel.dataset.drop) return;
      verschieben(p, ausBerlin(ziel.dataset.drop, uhr(t)));
    });

    const detail = $('#detail');
    detail.addEventListener('click', (e) => {
      const p = finde(z.detail); if (!p) return;
      if (e.target.closest('.zu')) return detailSchliessen();
      const d = e.target.closest('[data-d]')?.dataset.d;
      if (d === 'zurueck') return zuruecknehmen(p);
      if (d === 'ausblenden') return zuruecknehmen(p, true);
      if (d === 'kopieren') return navigator.clipboard.writeText(z.voll?.caption || '').then(() => melde('Text kopiert.'), () => melde('Kopieren hat nicht geklappt.'));
      const plus = e.target.closest('[data-plus]');
      if (plus) { const t = eff(p); verschieben(p, ausBerlin(keyPlus(tagKey(t), +plus.dataset.plus), uhr(t))); }
    });
    detail.addEventListener('submit', (e) => {
      e.preventDefault();
      const p = finde(z.detail), f = new FormData(e.target);
      if (p && f.get('tag') && f.get('zeit')) verschieben(p, ausBerlin(f.get('tag'), f.get('zeit')));
    });

    document.addEventListener('keydown', (e) => {
      if (!planerAktiv()) return;
      if (e.key === 'Escape' && z.detail) return detailSchliessen();
      if (e.target.closest('input,select,textarea,video,[contenteditable]') || e.metaKey || e.ctrlKey || e.altKey || !z.geladen) return;
      if (e.key === '/') { e.preventDefault(); $('#q').focus(); }
      else if (e.key === 'ArrowLeft') schritt(-1);
      else if (e.key === 'ArrowRight') schritt(1);
      else if (e.key.toLowerCase() === 'h') geheZu(heute());
      else if (['1', '2', '3'].includes(e.key)) { z.ansicht = ['tag', 'woche', 'monat'][+e.key - 1]; zeichnen(); }
    });
    document.addEventListener('visibilitychange', () => { if (!document.hidden && z.geladen) laden(true); });
    setInterval(() => { if (!document.hidden && z.geladen && !z.laedt) laden(true); }, 5 * 60000);

    $('#theme').onclick = () => {
      const dunkel = document.documentElement.getAttribute('data-theme') === 'dark';
      document.documentElement.setAttribute('data-theme', dunkel ? 'light' : 'dark');
      try { localStorage.setItem('cf_theme', dunkel ? 'light' : 'dark'); } catch (err) { /* ohne Speicher weiter */ }
    };
    $('#logout').onclick = abmelden;
    $('#loginform').addEventListener('submit', async (e) => {
      e.preventDefault();
      const knopf = e.target.querySelector('button'), fehler = $('#li_err');
      fehler.textContent = ''; knopf.disabled = true;
      const { error } = await sb.auth.signInWithPassword({ email: ($('#li_email').value || '').trim(), password: $('#li_pass').value || '' });
      knopf.disabled = false;
      if (error) fehler.textContent = 'Anmeldung fehlgeschlagen: ' + error.message; else $('#li_pass').value = '';
    });
  }

  /* ---------- Anmeldung ---------- */
  function zeige(angemeldet) {
    $('#login').hidden = angemeldet; $('#app').hidden = !angemeldet; $('#app').classList.remove('nurinhalt');
    if (!angemeldet) { $('#detail').hidden = true; document.body.classList.remove('detail-an'); }
  }
  async function start(session) {
    z.ich.id = session.user.id;
    const { data: darf } = await sb.rpc('ist_mitglied'); // Gründer und technisches Konto
    if (!darf) {
      zeige(true); $('#app').classList.add('nurinhalt');
      einsetzen($('#main'), '<div class="leerzustand"><p><b>Für dieses Konto ist die Content-Seite nicht freigegeben.</b></p><p><button class="tbtn" id="raus">Abmelden</button></p></div>');
      $('#raus').onclick = abmelden;
      return;
    }
    const { data } = await sb.from('mitglieder').select('name').eq('user_id', z.ich.id).maybeSingle();
    $('#ich').textContent = data?.name || session.user.email || '';
    zeige(true);
    const offen = hashLesen(); $('#q').value = z.f.q;
    await laden();
    if (offen) detailOeffnen(offen);
    document.dispatchEvent(new CustomEvent('cms-bereit'));
  }

  // Abmelden lädt die Seite neu. Nur so sind Posts, Texte, signierte Adressen und noch laufende Anfragen sicher weg.
  // Einzeln aufräumen ließ Detail, Filter und Stand im DOM stehen, und ein laufendes Video spielte versteckt weiter.
  // Das Video vorher anhalten, damit bis zum Neuladen kein Ton läuft.
  // Vorher kommen Suchtext, Filter und Post-Nummer aus der Adresse: Wer danach am Gerät sitzt, soll sie nicht in der
  // Adresszeile lesen. Ansicht und Tag bleiben.
  function neuLaden() {
    const v = $('#detail video'); if (v) v.pause();
    if (!z.tag) hashLesen(); // Abmelden noch vor dem Start: Ansicht und Tag stehen dann erst in der Adresse
    try { history.replaceState(null, '', '#' + new URLSearchParams({ a: z.ansicht, t: z.tag })); } catch (e) { /* dann bleibt die Adresse, neu geladen wird trotzdem */ }
    location.reload();
  }
  // signOut meldet einen Fehler nur zurück (kein Netz, Server antwortet nicht). Dann gibt es kein SIGNED_OUT, die Sitzung
  // bleibt bestehen und die Seite angemeldet. Das muss man sehen, vor allem an einem geteilten Gerät.
  async function abmelden() {
    let fehler;
    try { fehler = (await sb.auth.signOut()).error; } catch (e) { fehler = e; }
    if (fehler) melde('Abmelden hat nicht geklappt, du bist noch angemeldet. Bitte Verbindung prüfen und noch einmal versuchen.', { text: 'Noch einmal', fn: abmelden });
  }

  document.addEventListener('cms-planer', () => { if (z.geladen) zeichnen(); });
  verdrahten();
  // Keine Supabase-Aufrufe direkt im Auth-Callback (supabase-js kann sonst hängen), deshalb setTimeout.
  sb.auth.onAuthStateChange((ereignis, session) => {
    if (ereignis === 'SIGNED_OUT') {
      // War in diesem Tab niemand angemeldet, gibt es nichts zu räumen (und so auch keine Ladeschleife)
      if (!z.ich.id) { setTimeout(() => zeige(false), 0); return; }
      return neuLaden();
    }
    if ((ereignis === 'SIGNED_IN' || ereignis === 'INITIAL_SESSION') && session && session.user) {
      if (session.user.id === z.ich.id) return; // dasselbe Konto (z. B. Fokus zurück)
      if (z.ich.id) return neuLaden(); // anderes Konto im selben Tab: nichts vom vorigen darf stehen bleiben
      z.ich.id = session.user.id; // gleich merken, damit auch ein Abmelden vor start() neu lädt
      setTimeout(() => start(session), 0);
    } else if (ereignis === 'INITIAL_SESSION') setTimeout(() => zeige(false), 0);
  });
})();
