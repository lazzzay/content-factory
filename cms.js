/* Vereinigtes CMS auf /content und /posting. Cloud-Automatik bleibt erreichbar und braucht keinen Mac.
   Der Mac-Planer bleibt in content.js als Fallback. Nichts wird hier veröffentlicht: Freigeben setzt nur
   freigabe=freigegeben, die Datenbank aus 0023 entscheidet Publisher oder Aufgabe. */
(function () {
  'use strict';

  const C = () => window.CmsLogik;
  const Rev = () => window.RevisionLogik;
  const A = () => window.CloudAutomatikLogik;
  const L = () => window.PostingLogik;
  const SPALTEN = 'id,kanal_id,marke,plattform_code,geplant_fuer,status,freigabe,titel,text,medien,zusatz,ergebnis,extern_id';
  const SPALTEN_CMS = SPALTEN + ',pipeline,format,sprache,qc_notiz,aenderung_notiz,gruppe,repost_von,repost_nach_tagen';
  const SPALTEN_MASSE = SPALTEN_CMS + ',konto_art,exportiert_am';
  const SPALTEN_MASSE_OHNE_CMS = SPALTEN + ',konto_art,exportiert_am';
  const KANAL_SPALTEN = 'id,schluessel,marke,plattform,plattform_code,handle,url,quelle,veroeffentlichung,hinweis,aktiv,anschluss,automatisch,bestaetigt';
  const KANAL_SPALTEN_MASSE = KANAL_SPALTEN + ',konto_art';
  const QUEUE_TABS = [
    ['entwurf', 'Entwurf'],
    ['freigabe', 'Wartet auf Freigabe'],
    ['geplant', 'Geplant'],
    ['veroeffentlicht', 'Veröffentlicht'],
  ];

  const z = {
    ansicht: 'kalender',
    f: { marke: '', plattform: '', format: '', status: '', stand: '', konto_art: '', q: '' },
    kanaele: [], beitraege: [], aufgaben: [], laeufe: [],
    hatPipeline: false, hatCloud: false, hatMasse: false, fehlt: '', fehler: '', laedt: false, geladen: false,
    wahl: null, kanalWahl: null, ich: '', woche: '', kalenderArt: 'woche', queueTab: 'freigabe',
    zeigenForm: false, schublade: '', slide: 0,
    entwurf: {
      marke: 'brand-a', kanaele: [], termin: '', titel: '', text: '', format: '',
      link: '', gruppeMehr: true, repost: false, konto_art: 'main',
      snap_typ: 'spotlight', snap_tags: '', snap_link: '', snap_sound: '',
    },
    dateien: [],
    planerBereit: false,
  };
  const signiert = new Map();

  const $ = (s) => document.querySelector(s);
  const h = (s) => C().escapeHtml(s);
  function einsetzen(el, html) {
    if (!el) return;
    const doc = new DOMParser().parseFromString(`<body>${html}</body>`, 'text/html');
    el.replaceChildren(...doc.body.childNodes);
  }
  function melde(text) {
    if (typeof window.cmsToast === 'function') return window.cmsToast(text);
    const t = $('#toast');
    if (!t) return;
    t.textContent = text;
    t.classList.add('on');
    setTimeout(() => t.classList.remove('on'), 4500);
  }
  const client = () => (typeof sb !== 'undefined' ? sb : null);
  const kanal = (id) => z.kanaele.find((k) => String(k.id) === String(id));
  const beitrag = (id) => z.beitraege.find((b) => String(b.id) === String(id));

  function vorschlagTermin() {
    const morgen = new Date(Date.now() + 24 * 60 * 60 * 1000);
    const tag = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Europe/Berlin', year: 'numeric', month: '2-digit', day: '2-digit',
    }).format(morgen);
    return tag + 'T18:00';
  }
  if (!z.entwurf.termin) z.entwurf.termin = vorschlagTermin();

  function heuteKey() {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Europe/Berlin', year: 'numeric', month: '2-digit', day: '2-digit',
    }).format(new Date());
  }
  function tagKey(iso) {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Europe/Berlin', year: 'numeric', month: '2-digit', day: '2-digit',
    }).format(d);
  }
  function montag(key) {
    const [y, m, d] = key.split('-').map(Number);
    const utc = Date.UTC(y, m - 1, d, 12);
    const wt = (new Date(utc).getUTCDay() + 6) % 7;
    return new Date(utc - wt * 86400000).toISOString().slice(0, 10);
  }
  function plus(key, n) {
    const [y, m, d] = key.split('-').map(Number);
    return new Date(Date.UTC(y, m - 1, d + n, 12)).toISOString().slice(0, 10);
  }
  function monatStart(key) {
    return key.slice(0, 8) + '01';
  }
  function monatRaster(key) {
    const start = montag(monatStart(key));
    return Array.from({ length: 42 }, (_, i) => plus(start, i));
  }
  function tagKurz(key) {
    const [y, m, d] = key.split('-').map(Number);
    return new Intl.DateTimeFormat('de-DE', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' })
      .format(new Date(Date.UTC(y, m - 1, d, 12)));
  }
  function uhrzeit(iso) {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    return new Intl.DateTimeFormat('de-DE', { timeZone: 'Europe/Berlin', hour: '2-digit', minute: '2-digit' }).format(d);
  }

  function pfad() {
    return location.pathname.replace(/\/$/, '') || '/';
  }
  function postingPfad() {
    return ['/posten', '/posting'].includes(pfad());
  }

  function lesenAnsicht() {
    const q = new URLSearchParams(location.search);
    const hash = new URLSearchParams(location.hash.slice(1));
    if (hash.get('a') === 'ueberarbeitung' || q.get('v') === 'ueberarbeitung') return 'ueberarbeitung';
    if (hash.get('a') || q.get('v') === 'planer' || q.get('planer') === '1') return 'planer';
    const v = q.get('v') || '';
    if (v === 'freigabe' || v === 'pipeline' || v === 'queue') return 'queue';
    if (['kalender', 'slots', 'kanaele', 'cloud', 'planer', 'snapchat', 'aufgaben', 'ueberarbeitung'].includes(v)) return v;
    if (C().ANSICHTEN.some(([k]) => k === v)) return v;
    if (postingPfad()) return 'slots';
    return 'kalender';
  }

  function adresseSchreiben() {
    const q = new URLSearchParams(location.search);
    if (z.ansicht === 'planer') q.set('v', 'planer');
    else q.set('v', z.ansicht === 'queue' ? 'freigabe' : z.ansicht);
    const hashZiel = z.ansicht === 'ueberarbeitung' ? '#a=ueberarbeitung' : (z.ansicht === 'planer' ? location.hash : '');
    for (const k of ['marke', 'plattform', 'format', 'status', 'stand', 'konto_art']) {
      if (z.f[k]) q.set(k, z.f[k]); else q.delete(k);
    }
    const zielPfad = (z.ansicht === 'slots' || z.ansicht === 'kanaele' || z.ansicht === 'snapchat' || z.ansicht === 'aufgaben')
      ? '/posting' : '/content';
    const neu = (z.ansicht === 'planer' ? '/content' : zielPfad) + '?' + q.toString() + hashZiel;
    history.replaceState(null, '', neu);
  }

  function sichtbar() {
    return z.beitraege.filter((b) => C().passtBeitrag(b, kanal(b.kanal_id), z.f));
  }

  async function laden() {
    const db = client();
    if (!db || z.laedt) return;
    z.laedt = true; z.fehler = '';
    try {
      let kanaele = await db.from('posting_kanaele').select(KANAL_SPALTEN_MASSE).order('marke').order('plattform');
      if (kanaele.error && C().fehlendeMasseSpalte(kanaele.error)) {
        z.hatMasse = false;
        kanaele = await db.from('posting_kanaele').select(KANAL_SPALTEN).order('marke').order('plattform');
      } else if (!kanaele.error) {
        z.hatMasse = true;
      }
      let beitraege = await db.from('posting_beitraege').select(SPALTEN_MASSE).order('geplant_fuer').limit(2000);
      if (beitraege.error && C().fehlendeMasseSpalte(beitraege.error)) {
        z.hatMasse = false;
        beitraege = await db.from('posting_beitraege').select(SPALTEN_CMS).order('geplant_fuer').limit(2000);
      }
      if (beitraege.error && C().fehlendeCmsSpalte(beitraege.error)) {
        z.hatPipeline = false;
        beitraege = await db.from('posting_beitraege').select(z.hatMasse ? SPALTEN_MASSE_OHNE_CMS : SPALTEN).order('geplant_fuer').limit(2000);
      } else if (!beitraege.error) {
        z.hatPipeline = true;
      }
      const aufgaben = await db.from('posting_aufgaben').select('id,beitrag_id,status,titel,text,medien,geplant_fuer,notiz,erledigt_am').order('geplant_fuer').limit(500);
      let laeufe = await db.from('cloud_automatik_laeufe').select('id,gestartet_am,art,status,bericht').order('gestartet_am', { ascending: false }).limit(12);
      if (laeufe.error) {
        z.hatCloud = false;
        z.laeufe = [];
      } else {
        z.hatCloud = true;
        z.laeufe = laeufe.data || [];
      }
      const meldung = (kanaele.error || beitraege.error || aufgaben.error || {}).message || '';
      if (/does not exist|could not find the table|schema cache/i.test(meldung)) {
        z.fehlt = '0023'; z.kanaele = []; z.beitraege = []; z.aufgaben = [];
      } else if (kanaele.error || beitraege.error || aufgaben.error) {
        throw kanaele.error || beitraege.error || aufgaben.error;
      } else {
        z.fehlt = '';
        z.kanaele = kanaele.data || [];
        z.beitraege = beitraege.data || [];
        z.aufgaben = aufgaben.data || [];
      }
      z.geladen = true;
    } catch (e) {
      z.fehler = (e && e.message) || String(e);
    } finally {
      z.laedt = false;
      zeichnen();
    }
  }

  async function patch(tabelle, id, felder) {
    const db = client();
    const { data, error } = await db.from(tabelle).update(felder).eq('id', id).select();
    if (error) { melde(error.message); return null; }
    return data && data[0];
  }

  async function signiere(medien) {
    const db = client();
    const pfade = (medien || [])
      .filter((m) => m && m.pfad && !(m.url && /^https:\/\//.test(String(m.url))))
      .map((m) => m.pfad)
      .filter((p) => !((signiert.get(p) || {}).bis > Date.now() + 120000));
    if (!db || !pfade.length) return;
    const { data } = await db.storage.from('posting-medien').createSignedUrls(pfade, 3600);
    for (const d of data || []) if (d.signedUrl) signiert.set(d.path, { url: d.signedUrl, bis: Date.now() + 3500000 });
  }

  function statusKlasse(b) {
    const p = C().pipelineVon(b);
    if (p === 'veroeffentlicht') return 'ok';
    if (p === 'fehlgeschlagen' || p === 'abgelehnt') return 'warn';
    if (p === 'freigabe' || p === 'pruefung' || b.status === 'entwurf') return 'warte';
    return '';
  }

  function titelVon(b) {
    const k = kanal(b.kanal_id);
    return b.titel || (b.text || '').trim().split('\n')[0].slice(0, 80) || (k ? k.handle : 'Beitrag');
  }

  function thumbHtml(b) {
    const medien = Array.isArray(b.medien) ? b.medien : [];
      const bild = medien.find((m) => m && C().istBildMedium(m, mediumUrl(m) || m.url) && mediumUrl(m));
    if (bild) return `<span class="cms-thumb"><img src="${h(mediumUrl(bild))}" alt=""></span>`;
    const info = C().medienInfo(medien);
    return `<span class="cms-thumb">${info.hatVideo ? 'Video' : info.bilder ? 'Bild' : 'Text'}</span>`;
  }

  function zeileHtml(b, extra) {
    const k = kanal(b.kanal_id);
    const plattform = k ? k.plattform : (C().PLATTFORM[b.plattform_code] || b.plattform_code);
    const frei = extra === 'freigabe' && b.status === 'entwurf'
      ? `<button type="button" class="tbtn mini accent" data-frei="${b.id}">Freigeben</button>`
      : `<span class="cms-status ${statusKlasse(b)}">${h(C().pipelineLabel(b))}</span>`;
    const trial = C().trialReelLabel(b);
    return `<div class="cms-zeile ${z.wahl === b.id ? 'on' : ''}">
      <button type="button" class="cms-zeile-haupt" data-wahl="${b.id}">
        ${thumbHtml(b)}
        <span><b>${h(titelVon(b))}</b><small>${h(C().markeLabel(b.marke))} · ${h(plattform)} · ${h(L().formatBerlin(b.geplant_fuer))}</small>${trial ? `<span class="cms-badge">${h(trial)}</span>` : ''}</span>
      </button>
      ${frei}
    </div>`;
  }

  function chipHtml(b) {
    const trial = C().trialReelLabel(b);
    return `<button type="button" class="cms-chip" data-wahl="${b.id}"><b>${h(uhrzeit(b.geplant_fuer))} ${h(titelVon(b))}</b><small>${h(C().markeLabel(b.marke))} · ${h(C().pipelineLabel(b))}${trial ? ' · ' + h(trial) : ''}</small></button>`;
  }

  function mediumUrl(m) {
    if (!m) return '';
    if (m.url && /^https:\/\//.test(String(m.url))) return m.url;
    if (m.pfad && (signiert.get(m.pfad) || {}).url) return signiert.get(m.pfad).url;
    return '';
  }

  async function kopiereText(wert) {
    const text = String(wert == null ? '' : wert);
    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch (e) { /* Fallback darunter */ }
    try {
      const feld = document.createElement('textarea');
      feld.value = text;
      feld.setAttribute('readonly', '');
      feld.style.position = 'fixed';
      feld.style.left = '-9999px';
      document.body.appendChild(feld);
      feld.select();
      const ok = document.execCommand('copy');
      feld.remove();
      return !!ok;
    } catch (e) {
      return false;
    }
  }

  function vorschauFuer(b) {
    const plan = C().medienVorschau(b && b.medien, mediumUrl);
    if (plan.typ === 'karussell') plan.index = z.slide;
    return plan;
  }

  function medienHtml(medien) {
    return C().vorschauHtml(C().medienVorschau(medien, mediumUrl));
  }

  function wegHinweis(k) {
    if (!k) return '';
    if (L().gehtAnPublisher(k)) {
      return k.anschluss === 'bereit'
        ? 'Nach der Freigabe wartet der Beitrag auf den Publisher. Gesendet wird hier nichts.'
        : 'Nach der Freigabe wartet der Beitrag. Gesendet wird erst, wenn der Kanal auf Bereit steht und Zugangsdaten auf dem Server liegen.';
    }
    if (!k.bestaetigt) return 'Konto noch nicht bestätigt. Nach der Freigabe entsteht eine Aufgabe.';
    if (k.veroeffentlichung === 'manual') return 'Keine Schnittstelle. Nach der Freigabe entsteht eine Aufgabe zum Kopieren.';
    if (k.veroeffentlichung === 'official_api_limited') return 'Eingeschränkte Schnittstelle. Nach der Freigabe entsteht eine Aufgabe.';
    return 'Automatik ist aus. Nach der Freigabe entsteht eine Aufgabe.';
  }

  function darfBearbeiten(b) {
    return b && ['entwurf', 'abgelehnt', 'fehlgeschlagen'].includes(b.status);
  }

  function snapDownloadHtml(b) {
    const liste = C().snapDownloads(b.medien);
    if (!liste.length) return '<p class="cms-notiz">Kein Medium zum Herunterladen.</p>';
    return '<div class="aktionen cms-snap-downloads">' + liste.map((m, i) => {
      const fertig = m.url || (m.pfad && (signiert.get(m.pfad) || {}).url) || '';
      const href = fertig || '#';
      return `<a class="tbtn" href="${h(href)}" download="${h(m.name)}" data-snapdl="${b.id}" data-snapdli="${i}">${h(m.name)} herunterladen</a>`;
    }).join('') + '</div>';
  }

  function aktionenHtml(b) {
    const aktionen = [];
    if (b.status === 'entwurf') {
      if (z.hatPipeline && C().pipelineVon(b) === 'entwurf') aktionen.push(`<button type="button" class="tbtn" data-pipe="${b.id}" data-stufe="pruefung">In die Prüfung</button>`);
      if (z.hatPipeline && C().pipelineVon(b) !== 'freigabe') aktionen.push(`<button type="button" class="tbtn" data-pipe="${b.id}" data-stufe="freigabe">Zur Freigabe legen</button>`);
      aktionen.push(`<button type="button" class="tbtn accent" data-frei="${b.id}">Freigeben</button>`);
      aktionen.push(`<button type="button" class="tbtn" data-aenderung="${b.id}">Änderung anfordern</button>`);
      aktionen.push(`<button type="button" class="tbtn" data-nein="${b.id}">Ablehnen</button>`);
    }
    if (b.status === 'abgelehnt') aktionen.push(`<button type="button" class="tbtn" data-zurueck="${b.id}">Zurück in den Entwurf</button>`);
    if (b.status === 'veroeffentlicht') aktionen.push(`<button type="button" class="tbtn" data-repost="${b.id}">Repost in 90 Tagen als Entwurf</button>`);
    if (['freigegeben', 'fehlgeschlagen', 'manuell'].includes(b.status)) {
      aktionen.push(`<button type="button" class="tbtn" data-online="${b.id}">Als veröffentlicht markieren</button>`);
    }
    if (b.plattform_code === 'snapchat' && b.freigabe === 'freigegeben' && b.status !== 'veroeffentlicht') {
      const typ = C().snapTypVon(b);
      aktionen.unshift(`<button type="button" class="tbtn accent" data-snap1="${b.id}">1-Klick-Export</button>`);
      aktionen.push(`<button type="button" class="tbtn" data-snap="${b.id}" data-snaptyp="${h(typ)}">${typ === 'story' ? 'Story-Text kopieren' : 'Spotlight-Text kopieren'}</button>`);
      aktionen.push(`<a class="tbtn" href="${h(C().snapZielUrl(typ))}" target="_blank" rel="noopener">${typ === 'story' ? 'Snapchat öffnen' : 'profile.snapchat.com'}</a>`);
      aktionen.push(`<button type="button" class="tbtn" data-snapexport="${b.id}">Als exportiert merken</button>`);
    }
    return aktionen.join('');
  }

  function schubladeBeitrag(b) {
    const k = kanal(b.kanal_id);
    const edit = darfBearbeiten(b);
    const termin = L().feldBerlin(b.geplant_fuer);
    return `<header><h2>${h(titelVon(b))}</h2><button type="button" class="tbtn mini still" data-zu>Schließen</button></header>
      <div class="inhalt">
        <div class="meta"><span class="cms-status ${statusKlasse(b)}">${h(C().pipelineLabel(b))}</span><span>${h(C().markeLabel(b.marke))}</span><span>${h(k ? k.plattform : '')}</span><span>${h(k ? k.handle : '')}</span>${C().trialReelLabel(b) ? `<span class="cms-badge">${h(C().trialReelLabel(b))}</span>` : ''}</div>
        ${b.aenderung_notiz ? `<p class="cms-notiz"><b>Änderung angefordert:</b> ${h(b.aenderung_notiz)}</p>` : ''}
        ${b.qc_notiz ? `<p class="cms-notiz"><b>Prüfung:</b> ${h(b.qc_notiz)}</p>` : ''}
        ${C().vorschauHtml(vorschauFuer(b))}
        ${b.plattform_code === 'snapchat' ? snapDownloadHtml(b) : ''}
        <label>Titel<input id="cmsTitelFeld" maxlength="300" value="${h(b.titel || '')}" ${edit ? '' : 'readonly'}></label>
        <label>Text<textarea id="cmsTextFeld" maxlength="10000" ${edit ? '' : 'readonly'}>${h(b.text || '')}</textarea></label>
        ${C().inhaltHtml(b)}
        <label>Termin (Berlin)<input id="cmsTerminFeld" type="datetime-local" value="${h(termin)}" ${edit ? '' : 'readonly'}></label>
        ${edit ? `<div class="aktionen"><button type="button" class="tbtn accent" data-speichern="${b.id}">Speichern</button></div>` : '<p class="cms-notiz">Nach der Freigabe bleiben Text und Termin fest.</p>'}
        <p class="cms-notiz">${h(wegHinweis(k))}</p>
        <div class="aktionen">${aktionenHtml(b)}</div>
      </div>`;
  }

  function schubladeKanal(k) {
    const stand = C().kanalStand(k);
    const auto = k.veroeffentlichung === 'official_api'
      ? `<label><input type="checkbox" data-auto="${k.id}"${k.automatisch ? ' checked' : ''}${k.bestaetigt ? '' : ' disabled'}> automatisch posten</label>`
      : '<p class="cms-notiz">Dieser Kanal geht von Hand.</p>';
    const anschluss = k.veroeffentlichung === 'official_api'
      ? `<label>Anschluss<select data-anschluss="${k.id}"><option value="aus"${k.anschluss === 'aus' ? ' selected' : ''}>Aus</option><option value="bereit"${k.anschluss === 'bereit' ? ' selected' : ''}>Bereit</option></select></label>`
      : '';
    const best = k.bestaetigt ? '' : `<button type="button" class="tbtn" data-best="${k.id}">Konto bestätigen</button>`;
    return `<header><h2>${h(k.handle)}</h2><button type="button" class="tbtn mini still" data-zu>Schließen</button></header>
      <div class="inhalt">
        <div class="meta"><span class="cms-status ${stand.schluessel === 'bereit' ? 'ok' : ''}">${h(stand.label)}</span><span>${h(C().markeLabel(k.marke))}</span><span>${h(k.plattform)}</span><span>${h(C().kontoArtLabel(C().kontoArtVon(k)))}</span></div>
        ${k.url ? `<p><a href="${h(k.url)}" target="_blank" rel="noopener">${h(k.url)}</a></p>` : ''}
        <p class="cms-notiz">${h(k.hinweis || 'Kein Hinweis hinterlegt.')}</p>
        ${anschluss}${auto}
        <div class="aktionen">${best}</div>
      </div>`;
  }

  function formularHtml() {
    const e = z.entwurf;
    const passende = z.kanaele.filter((k) => k.marke === e.marke && k.aktiv !== false && (!e.konto_art || C().kontoArtVon(k) === e.konto_art));
    const dateiText = z.dateien.length ? z.dateien.map((d) => d.name).join(', ') : 'noch keine Datei';
    const snapGewaehlt = passende.some((k) => e.kanaele.includes(String(k.id)) && k.plattform_code === 'snapchat');
    return `<header><h2>Neuer Entwurf</h2><button type="button" class="tbtn mini still" data-zu>Schließen</button></header>
    <div class="inhalt"><form id="cmsForm" class="cms-form">
      <label>Marke<select name="marke">${C().MARKEN.map((m) => `<option value="${h(m.id)}"${e.marke === m.id ? ' selected' : ''}>${h(m.label)}</option>`).join('')}</select></label>
      <label>Konto-Art<select name="konto_art">
        <option value="main"${e.konto_art === 'main' ? ' selected' : ''}>Main</option>
        <option value="masse"${e.konto_art === 'masse' ? ' selected' : ''}>Masse / Clipping</option>
        <option value="sonst"${e.konto_art === 'sonst' ? ' selected' : ''}>Weitere</option>
      </select></label>
      <label>Termin (Berlin)<input name="termin" type="datetime-local" value="${h(e.termin)}" required></label>
      <label>Format<select name="format"><option value="">automatisch</option>${C().FORMATE.map((f) => `<option${e.format === f ? ' selected' : ''}>${h(f)}</option>`).join('')}</select></label>
      <div class="breit"><span class="lbl">Kanäle (${h(C().kontoArtLabel(e.konto_art))})</span><div class="cms-kanaele-wahl">${passende.map((k) => `<label class="art-${h(C().kontoArtVon(k))}"><input type="checkbox" name="kanal" value="${k.id}"${e.kanaele.includes(String(k.id)) ? ' checked' : ''}> ${h(k.plattform)} · ${h(k.handle)}</label>`).join('') || '<span class="cms-notiz">Keine Kanäle für diese Marke und Konto-Art.</span>'}</div>
        <p class="cms-notiz">Main und Masse bleiben getrennt. Ein Entwurf geht nur an Konten derselben Art.</p></div>
      ${snapGewaehlt ? `<label>Snapchat-Typ<select name="snap_typ"><option value="spotlight"${e.snap_typ === 'spotlight' ? ' selected' : ''}>Spotlight</option><option value="story"${e.snap_typ === 'story' ? ' selected' : ''}>Story</option></select></label>
      <label>Snapchat-Tags<input name="snap_tags" maxlength="240" value="${h(e.snap_tags)}"></label>
      <label>Snapchat-Link<input name="snap_link" type="url" value="${h(e.snap_link)}" placeholder="https://"></label>
      <label>Snapchat-Sound<input name="snap_sound" maxlength="120" value="${h(e.snap_sound)}"></label>` : ''}
      <label class="breit">Titel<input name="titel" maxlength="300" value="${h(e.titel)}"></label>
      <label class="breit">Text<textarea name="text" maxlength="10000">${h(e.text)}</textarea></label>
      <label class="breit">Öffentliche Medien-Links<textarea name="link" rows="3" placeholder="https://&#10;ein Link je Zeile, 2 bis 10 Bilder für ein Instagram-Karussell">${h(e.link)}</textarea></label>
      <div><span>Datei</span><label class="tbtn" for="cmsDatei">Datei wählen</label><input id="cmsDatei" class="po-datei" type="file" accept="image/jpeg,image/png,image/webp,video/mp4" multiple><span class="cms-notiz">${h(dateiText)}</span></div>
      <label class="breit"><span><input type="checkbox" name="repost"${e.repost ? ' checked' : ''}> Nach 90 Tagen einen neuen Entwurf vormerken</span></label>
      <div class="breit aktionen"><button type="submit" class="tbtn accent">Entwurf speichern</button>
        <span class="cms-notiz">Ein neuer Beitrag ist immer ein Entwurf. ${h(C().markeVon(e.marke).spracheLabel)} für ${h(C().markeLabel(e.marke))}.</span></div>
    </form></div>`;
  }

  function zeichneSchublade() {
    const hinter = $('#cmsSchubladeHinter');
    const box = $('#cmsSchublade');
    if (!hinter || !box) return;
    let html = '';
    if (z.zeigenForm) html = formularHtml();
    else if (z.kanalWahl) {
      const k = z.kanaele.find((x) => String(x.id) === String(z.kanalWahl));
      if (k) html = schubladeKanal(k);
    } else if (z.wahl && beitrag(z.wahl)) html = schubladeBeitrag(beitrag(z.wahl));
    const offen = !!html && z.ansicht !== 'planer';
    hinter.hidden = !offen;
    box.hidden = !offen;
    if (offen) einsetzen(box, html);
    verdrahten();
  }

  function markenHtml() {
    const marken = [['', 'Alle'], ['brand-a', 'Brand A'], ['brand-b', 'Brand B'], ['brand-c', 'Brand C']];
    return marken.map(([id, label]) => `<button type="button" class="chip ${z.f.marke === id ? 'on' : ''}" data-marke="${h(id)}">${h(label)}</button>`).join('');
  }

  function unterHtml() {
    if (z.ansicht === 'planer') return '';
    if (['slots', 'kanaele', 'snapchat', 'aufgaben'].includes(z.ansicht) || postingPfad()) {
      return `<button type="button" data-v="slots" class="${z.ansicht === 'slots' || z.ansicht === 'snapchat' || z.ansicht === 'aufgaben' ? 'on' : ''}">Geplante Slots</button>
        <button type="button" data-v="kanaele" class="${z.ansicht === 'kanaele' ? 'on' : ''}">Kanäle</button>`;
    }
    return `<button type="button" data-v="kalender" class="${z.ansicht === 'kalender' ? 'on' : ''}">Kalender</button>
      <button type="button" data-v="queue" class="${z.ansicht === 'queue' || z.ansicht === 'freigabe' || z.ansicht === 'pipeline' ? 'on' : ''}">Queue / Freigabe</button>
      <button type="button" data-v="ueberarbeitung" class="${z.ansicht === 'ueberarbeitung' ? 'on' : ''}">Überarbeitung</button>`;
  }

  function navHtml() {
    const kpiOpt = { hatPipeline: z.hatPipeline };
    const kpis = Rev() ? Rev().brandKpis(z.beitraege, kpiOpt) : null;
    const frei = kpis ? (kpis.Alle.offen || 0) : 0;
    const auf = z.aufgaben.filter((a) => a.status === 'offen').length;
    const snap = snapchatListe().filter((b) => !b.exportiert_am).length;
    const ueber = kpis ? (kpis.Alle.ueberarbeitung || 0) : 0;
    return C().ANSICHTEN.map(([k, n]) => {
      const zahl = k === 'freigabe' ? frei : k === 'aufgaben' ? auf : k === 'snapchat' ? snap : k === 'ueberarbeitung' ? ueber : 0;
      const ziel = k === 'freigabe' ? 'queue' : k;
      return `<button type="button" data-v="${ziel === 'queue' ? 'queue' : k}" class="${z.ansicht === ziel || (k === 'freigabe' && z.ansicht === 'queue') ? 'on' : ''}">${n}${zahl ? ` <span class="zahl">${zahl}</span>` : ''}</button>`;
    }).join('');
  }

  function titelFuerAnsicht() {
    if (z.ansicht === 'kalender') return 'Kalender';
    if (z.ansicht === 'queue' || z.ansicht === 'freigabe' || z.ansicht === 'pipeline') return 'Queue';
    if (z.ansicht === 'ueberarbeitung') return 'Überarbeitung';
    if (z.ansicht === 'kanaele') return 'Kanäle';
    if (z.ansicht === 'cloud') return 'Cloud-Automatik';
    if (z.ansicht === 'planer') return 'Mac-Planer (Fallback)';
    return 'Publishing';
  }

  function queueListe() {
    const liste = sichtbar();
    if (z.queueTab === 'entwurf') return liste.filter((b) => b.status === 'entwurf' && C().pipelineVon(b) === 'entwurf');
    if (z.queueTab === 'freigabe') {
      return liste.filter((b) => b.status === 'abgelehnt' || (b.status === 'entwurf' && (!z.hatPipeline || ['pruefung', 'freigabe'].includes(C().pipelineVon(b)))));
    }
    if (z.queueTab === 'geplant') return liste.filter((b) => ['freigegeben', 'manuell', 'in_arbeit', 'fehlgeschlagen'].includes(b.status));
    return liste.filter((b) => b.status === 'veroeffentlicht');
  }

  function zeichneKpis() {
    const box = $('#cmsKpis');
    if (!box) return;
    if (z.ansicht === 'planer' || !Rev()) {
      box.hidden = true;
      return;
    }
    const kpis = Rev().brandKpis(z.beitraege, { hatPipeline: z.hatPipeline });
    const aktiv = Rev().kpiFuerMarke(kpis, z.f.marke);
    const felder = [
      ['offen', 'Offen', 'queue'],
      ['freigegeben', 'Freigegeben', 'kalender'],
      ['ueberarbeitung', 'Überarbeitung', 'ueberarbeitung'],
      ['geplant', 'Geplant', 'kalender'],
    ];
    const haupt = felder.map(([k, label, ziel]) =>
      `<button type="button" class="cms-kpi" data-kpi="${ziel}" data-kpi-art="${k}"><b>${aktiv[k] || 0}</b><span>${label}</span></button>`
    ).join('');
    const marken = ['brand-a', 'brand-b', 'brand-c'].map((m) => {
      const k = kpis[m] || {};
      const offen = k.offen || 0;
      const ueber = k.ueberarbeitung || 0;
      const label = C().markeLabel(m);
      return `<button type="button" class="cms-kpi-marke ${z.f.marke === m ? 'on' : ''}" data-marke="${h(m)}" title="Marke: ${h(label)}, ${offen} offen, ${ueber} in Überarbeitung">${h(label)} · ${offen} offen / ${ueber} überarb.</button>`;
    }).join('');
    box.hidden = false;
    einsetzen(box, `<div class="cms-kpi-zeile">${haupt}</div><p class="cms-kpi-legende">Marken-Pillen: offen / Überarbeitung</p><div class="cms-kpi-marken">${marken}</div>`);
  }

  function ueberarbeitungHtml() {
    if (!Rev()) return '<div class="cms-leer"><p>Revisionslogik fehlt.</p></div>';
    const liste = Rev().revisionListe(z.beitraege, z.kanaele, { bereich: 'ueberarbeitung', marke: z.f.marke, hatPipeline: z.hatPipeline });
    if (!liste.length) {
      return '<div class="cms-leer"><b>Keine Beiträge in Überarbeitung.</b><p>Was in der Morgen-Freigabe zurückgeschickt wird, erscheint hier mit der Feedback-Notiz.</p></div>';
    }
    return `<div class="cms-revision-liste">${liste.map((e) => {
      return `<article class="cms-revision">
        <div class="cms-meta">
          <span class="cms-badge">${h(C().markeLabel(e.marke))}</span>
          <span>${h(e.handle ? '@' + String(e.handle).replace(/^@/, '') : '')}</span>
          <span>${h(Rev().plattformFormatAnzeige(C().PLATTFORM[e.plattform_code] || e.plattform_code, e.format || ''))}</span>
          <span>${h(e.geplant_fuer ? L().formatBerlin(e.geplant_fuer) : '')}</span>
        </div>
        <h2>${h(e.titel || e.text.slice(0, 80) || ('Beitrag ' + e.id))}</h2>
        <div class="cms-revision-notiz"><b>Feedback</b><p>${h(e.aenderung_notiz)}</p></div>
        <div class="cms-aktionen">
          <button type="button" class="tbtn" data-rev-kopie="${e.id}">Feedback kopieren</button>
          <button type="button" class="tbtn" data-rev-json="${e.id}">Als JSON exportieren</button>
          <button type="button" class="tbtn accent" data-wahl="${e.id}">Öffnen</button>
        </div>
      </article>`;
    }).join('')}</div>`;
  }

  function queueHtml() {
    const liste = queueListe();
    const tabs = QUEUE_TABS.map(([k, n]) => {
      const zahl = (() => {
        const alt = z.queueTab; z.queueTab = k; const c = queueListe().length; z.queueTab = alt; return c;
      })();
      return `<button type="button" data-queue="${k}" class="${z.queueTab === k ? 'on' : ''}">${n}${zahl ? ` <span class="zahl">${zahl}</span>` : ''}</button>`;
    }).join('');
    return `<div class="cms-tabs" role="tablist">${tabs}</div>
      <div class="cms-liste" style="margin-top:14px">${liste.map((b) => zeileHtml(b, z.queueTab === 'freigabe' ? 'freigabe' : '')).join('') || '<div class="cms-leer"><b>Nichts in dieser Liste.</b><p>Neue Entwürfe legst du mit + Neu an.</p></div>'}</div>`;
  }

  function kalenderHtml() {
    if (!z.woche) z.woche = montag(heuteKey());
    const liste = sichtbar();
    const steuer = `<div class="cms-kopf"><div class="cms-aktionen">
        <button type="button" class="tbtn" data-woche="${z.kalenderArt === 'monat' ? '-30' : '-7'}">Zurück</button>
        <button type="button" class="tbtn" data-woche="0">Heute</button>
        <button type="button" class="tbtn" data-woche="${z.kalenderArt === 'monat' ? '30' : '7'}">Weiter</button>
      </div>
      <div class="cms-tabs"><button type="button" data-kal="woche" class="${z.kalenderArt === 'woche' ? 'on' : ''}">Woche</button>
      <button type="button" data-kal="monat" class="${z.kalenderArt === 'monat' ? 'on' : ''}">Monat</button></div></div>`;
    if (z.kalenderArt === 'monat') {
      const tage = monatRaster(z.woche);
      const monat = z.woche.slice(0, 7);
      return `${steuer}<div class="cms-monat">${tage.map((tag) => {
        const teil = liste.filter((b) => tagKey(b.geplant_fuer) === tag);
        return `<section class="cms-mzelle ${tag === heuteKey() ? 'heute' : ''}"><h3>${h(tag.slice(8))}${tag.startsWith(monat) ? '' : ' ·'}</h3>
          ${teil.slice(0, 3).map(chipHtml).join('')}${teil.length > 3 ? `<p class="nichts">+${teil.length - 3}</p>` : ''}</section>`;
      }).join('')}</div>`;
    }
    const start = montag(z.woche);
    const tage = Array.from({ length: 7 }, (_, i) => plus(start, i));
    return `${steuer}<div class="cms-woche">${tage.map((tag) => {
      const teil = liste.filter((b) => tagKey(b.geplant_fuer) === tag);
      return `<section class="cms-tag ${tag === heuteKey() ? 'heute' : ''}"><h3>${h(tagKurz(tag))}</h3>
        ${teil.map(chipHtml).join('') || '<p class="nichts">nichts geplant</p>'}</section>`;
    }).join('')}</div>`;
  }

  function slotsHtml() {
    const liste = sichtbar()
      .filter((b) => ['freigegeben', 'manuell', 'in_arbeit', 'fehlgeschlagen'].includes(b.status) || (b.plattform_code === 'snapchat' && b.freigabe === 'freigegeben' && b.status !== 'veroeffentlicht' && b.status !== 'abgelehnt'))
      .sort((a, b) => String(a.geplant_fuer).localeCompare(String(b.geplant_fuer)));
    const aufgaben = z.aufgaben.filter((a) => a.status === 'offen');
    return `<div class="cms-liste">${liste.map((b) => zeileHtml(b)).join('') || '<div class="cms-leer"><b>Keine geplanten Slots.</b><p>Freigegebene Beiträge erscheinen hier.</p></div>'}</div>
      ${aufgaben.length ? `<div class="cms-kopf" style="margin-top:22px"><h2>Aufgaben von Hand</h2></div><div class="cms-liste">${aufgaben.map((a) => {
        const b = beitrag(a.beitrag_id);
        return `<button type="button" class="cms-zeile" data-wahl="${a.beitrag_id || ''}" data-aufgabe="${a.id}">
          <span class="cms-thumb">Aufgabe</span>
          <span><b>${h(a.titel || (b ? titelVon(b) : 'Aufgabe'))}</b><small>${h(L().formatBerlin(a.geplant_fuer))}</small></span>
          <span class="cms-status warte">offen</span></button>`;
      }).join('')}</div>` : ''}`;
  }

  function kanaeleHtml() {
    const liste = z.kanaele.filter((k) => C().passtKanal(k, z.f));
    const codes = [...new Set(liste.map((k) => k.plattform_code))].sort((a, b) => (C().PLATTFORM[a] || a).localeCompare(C().PLATTFORM[b] || b, 'de'));
    return codes.map((code) => {
      const teil = liste.filter((k) => k.plattform_code === code);
      return `<section class="cms-gruppe"><h2>${h(C().PLATTFORM[code] || code)}</h2>
        <table class="cms-tabelle"><thead><tr><th>Konto</th><th>Marke</th><th>Stand</th></tr></thead><tbody>
        ${teil.map((k) => {
          const stand = C().kanalStand(k);
          const bereit = stand.schluessel === 'bereit';
          return `<tr class="cms-kanal-zeile" data-kanal="${k.id}"><td>${h(k.handle)}</td><td>${h(C().markeLabel(k.marke))}</td>
            <td><span class="cms-status ${bereit ? 'ok' : ''}">${bereit ? 'bereit' : (stand.schluessel === 'aus' ? 'aus' : h(stand.label))}</span></td></tr>`;
        }).join('')}
        </tbody></table></section>`;
    }).join('') || '<div class="cms-leer"><b>Keine Kanäle für diesen Filter.</b></div>';
  }

  function snapchatListe() {
    return z.beitraege
      .filter((b) => b.plattform_code === 'snapchat' && b.freigabe === 'freigegeben' && b.status !== 'veroeffentlicht' && b.status !== 'abgelehnt')
      .sort((a, b) => String(a.geplant_fuer).localeCompare(String(b.geplant_fuer)));
  }

  function snapchatHtml() {
    const liste = snapchatListe();
    const haupt = z.kanaele.find((k) => k.schluessel === C().SNAP_HAUPT);
    return `${!haupt || haupt.aktiv === false ? '<div class="cms-leer"><b>Snapchat-Hauptkonto fehlt oder ist inaktiv.</b><p>Im SQL-Editor 0030_cms_masse_snapchat.sql ausführen.</p></div>' : ''}
      <div class="cms-liste">${liste.map((b) => zeileHtml(b)).join('') || '<div class="cms-leer"><b>Keine freigegebenen Snapchat-Beiträge.</b></div>'}</div>`;
  }

  function aufgabenHtml() {
    const liste = z.aufgaben.filter((a) => a.status === 'offen');
    return `<div class="cms-liste">${liste.map((a) => {
      const b = beitrag(a.beitrag_id);
      return `<div class="cms-zeile"><span class="cms-thumb">Aufgabe</span>
        <span><b>${h(a.titel || 'Aufgabe')}</b><small>${h(L().formatBerlin(a.geplant_fuer))}</small></span>
        <span class="cms-aktionen"><button type="button" class="tbtn mini" data-kopie="${a.id}">Text kopieren</button>
        <button type="button" class="tbtn mini accent" data-erledigt="${a.id}">Erledigt</button></span></div>`;
    }).join('') || '<div class="cms-leer"><b>Keine offenen Aufgaben.</b></div>'}</div>`;
  }

  function cloudHtml() {
    const heute = heuteKey();
    const tage = A().tageAb(heute, 7);
    const heuteDeckung = A().deckungFuerTag(z.kanaele, z.beitraege, heute);
    const woche = tage.map((tag) => A().deckungFuerTag(z.kanaele, z.beitraege, tag));
    const letzter = z.laeufe[0];
    const bereit = A().plattformBereitschaft(z.kanaele, {});
    const luecken = heuteDeckung.zeilen.filter((x) => x.stand === 'luecke').slice(0, 24);
    return `<div class="cms-kopf"><div><h1>Cloud-Automatik</h1><p>Tagesdeckung, Lauf-Log und Plattform-Stand. Nichts geht raus, bevor ein Gründer freigibt.</p></div>
        <div class="cms-aktionen"><button type="button" class="tbtn" id="cloudLauf">Lauf jetzt anstoßen</button></div></div>
      ${z.hatCloud ? '' : '<div class="cms-leer"><b>Lauf-Log noch nicht eingerichtet.</b><p>Im SQL-Editor 0028_cloud_automatik.sql und 0028_selbsttest.sql ausführen.</p></div>'}
      <div class="cms-cloud">
        <div class="cms-kachel"><b>${heuteDeckung.gefuellt}/${heuteDeckung.kanaele}</b><span>Kanäle heute mit fertigem Beitrag</span></div>
        <div class="cms-kachel ${heuteDeckung.luecke ? 'luecke' : ''}"><b>${heuteDeckung.luecke}</b><span>Lücken heute</span></div>
        <div class="cms-kachel"><b>${heuteDeckung.brief}</b><span>Slot-Briefe heute</span></div>
      </div>
      <div class="cms-woche">${woche.map((d) => `<section class="cms-tag ${d.tag === heute ? 'heute' : ''}"><h3>${h(d.tag)}</h3>
        <p class="cms-notiz">${d.gefuellt} gefüllt · ${d.brief} Brief · ${d.luecke} Lücke</p></section>`).join('')}</div>
      ${luecken.length ? `<div class="cms-kopf"><h2>Lücken heute</h2></div><div class="cms-liste">${luecken.map((x) => `<div class="cms-zeile"><span class="cms-thumb">Lücke</span><span><b>${h(x.kanal.handle)}</b><small>${h(C().markeLabel(x.kanal.marke))} · ${h(x.kanal.plattform)}</small></span><span class="cms-status warn">Lücke</span></div>`).join('')}</div>` : ''}
      <div class="cms-lauf" style="margin-top:18px">${letzter
        ? `<article class="cms-karte"><h3>Letzter Lauf</h3><p class="cms-notiz">${h(L().formatBerlin(letzter.gestartet_am))} · ${h(letzter.art)} · ${h(letzter.status)}</p></article>`
        : '<div class="cms-leer"><p>Noch kein Cloud-Lauf gespeichert.</p></div>'}
      </div>
      <div class="cms-liste" style="margin-top:14px">${bereit.map((p) => `<div class="cms-zeile"><span class="cms-thumb">${h(p.name.slice(0, 2))}</span><span><b>${h(p.name)}</b><small>${p.kanaele} Kanäle · ${p.schnittstelle} Schnittstelle</small></span><span class="cms-status">${p.manuell === p.kanaele ? 'von Hand' : 'Schnittstelle'}</span></div>`).join('')}</div>`;
  }

  function hinweisHtml() {
    if (z.fehlt === '0023') return '<b>Posting ist noch nicht eingerichtet.</b> Im SQL-Editor 0023_posting.sql und 0023_selbsttest.sql ausführen. Der Mac-Planer bleibt als Fallback nutzbar.';
    if (!z.hatPipeline && z.geladen && !z.fehlt) return '<b>Pipeline-Felder fehlen noch.</b> Freigabe und Publisher laufen wie bisher. Für Prüfung, Sprache und Repost im SQL-Editor 0027_cms.sql und 0027_selbsttest.sql ausführen.';
    if (!z.hatCloud && z.geladen && !z.fehlt) return '<b>Cloud-Automatik läuft schon in der Oberfläche.</b> Für Lauf-Log und Slot-Tabelle im SQL-Editor 0028_cloud_automatik.sql und 0028_selbsttest.sql ausführen. Freigabe durch einen Gründer bleibt Pflicht.';
    if (!z.hatMasse && z.geladen && !z.fehlt) return '<b>Main und Masse sind in der Oberfläche schon getrennt.</b> Für die Spalte konto_art, fehlende Masse-Kanäle und die Snapchat-Warteschlange im SQL-Editor 0030_cms_masse_snapchat.sql und 0030_selbsttest.sql ausführen.';
    return '';
  }

  function zeichnenPlaner(an) {
    document.body.classList.toggle('planer-an', an);
    document.body.classList.toggle('cms-an', !an);
    document.body.dataset.ansicht = an ? 'planer' : z.ansicht;
    const planer = $('#planer');
    const cms = $('#cms');
    if (planer) planer.hidden = !an;
    if (cms) cms.hidden = an;
    const suche = $('#q');
    if (suche) suche.placeholder = an ? 'Suche in Texten, Konten, Serien ( / )' : 'Suche in Beiträgen und Kanälen ( / )';
  }

  function zeichnenHuelle() {
    document.querySelectorAll('.cms-hauptnav [data-bereich]').forEach((a) => {
      const b = a.getAttribute('data-bereich');
      const an = (b === 'roh' || b === 'review' || b === 'ideen') ? false
        : b === 'posting' ? ['slots', 'kanaele', 'snapchat', 'aufgaben'].includes(z.ansicht)
        : b === 'content' ? !['slots', 'kanaele', 'snapchat', 'aufgaben'].includes(z.ansicht)
        : false;
      a.classList.toggle('on', an);
    });
    const titel = $('#cmsTitel');
    if (titel) titel.textContent = titelFuerAnsicht();
    const marken = $('#cmsMarken');
    if (marken) einsetzen(marken, markenHtml());
    zeichneKpis();
    const unter = $('#cmsUnter');
    if (unter) einsetzen(unter, unterHtml());
    const nav = $('#cmsNav');
    if (nav) einsetzen(nav, navHtml());
    const hin = $('#cmsHinweis');
    if (hin) {
      const text = hinweisHtml();
      hin.hidden = !text;
      einsetzen(hin, text);
    }
    const neu = $('#cmsNeuKopf');
    if (neu) neu.hidden = z.ansicht === 'planer' || z.ansicht === 'kanaele';
  }

  function zeichnen() {
    zeichnenHuelle();
    zeichnenPlaner(z.ansicht === 'planer');
    adresseSchreiben();
    if (z.ansicht === 'planer') {
      zeichneSchublade();
      return;
    }
    const main = $('#cms');
    if (!main) return;
    if (z.fehler && !z.kanaele.length) {
      einsetzen(main, `<div class="cms-leer"><p>Laden fehlgeschlagen: ${h(z.fehler)}</p></div>`);
      zeichneSchublade();
      return;
    }
    if (z.fehlt === '0023') {
      einsetzen(main, `<div class="cms-leer"><p><b>Die Posting-Tabellen fehlen noch.</b></p><p>Im SQL-Editor 0023_posting.sql und danach 0023_selbsttest.sql ausführen. Der Mac-Planer bleibt als Fallback nutzbar.</p></div>`);
      zeichneSchublade();
      return;
    }
    const html = {
      cloud: cloudHtml, queue: queueHtml, freigabe: queueHtml, kalender: kalenderHtml,
      pipeline: queueHtml, snapchat: snapchatHtml, kanaele: kanaeleHtml, aufgaben: aufgabenHtml, slots: slotsHtml,
      ueberarbeitung: ueberarbeitungHtml,
    }[z.ansicht];
    einsetzen(main, html ? html() : kalenderHtml());
    zeichneSchublade();
    const aktuell = beitrag(z.wahl);
    const medien = aktuell ? aktuell.medien : (z.ansicht === 'snapchat' || z.ansicht === 'slots' ? snapchatListe().flatMap((b) => b.medien || []) : sichtbar().flatMap((b) => b.medien || []));
    if (medien && medien.length) {
      signiere(medien).then(() => {
        const video = document.querySelector('.schublade video');
        if (video && !video.paused) return;
        const b = beitrag(z.wahl);
        if (b) {
          const block = document.querySelector('.schublade .cms-vorschau');
          if (block) {
            const html = C().vorschauHtml(vorschauFuer(b));
            const wrap = document.createElement('div');
            wrap.innerHTML = html;
            const neu = wrap.firstElementChild;
            if (neu) block.replaceWith(neu);
          }
        }
        document.querySelectorAll('.cms-thumb img').forEach((el) => {
          const zeile = el.closest('[data-wahl]');
          const b2 = zeile ? beitrag(zeile.getAttribute('data-wahl')) : null;
          if (!b2) return;
          const bild = (b2.medien || []).find((m) => m && C().istBildMedium(m, mediumUrl(m) || m.url) && mediumUrl(m));
          const url = bild ? mediumUrl(bild) : '';
          if (url && el.getAttribute('src') !== url) el.src = url;
        });
      }).catch(() => {});
    }
  }

  function formularLesen() {
    const form = $('#cmsForm');
    if (!form) return;
    const w = new FormData(form);
    z.entwurf.marke = String(w.get('marke') || 'brand-a');
    z.entwurf.konto_art = String(w.get('konto_art') || 'main');
    z.entwurf.termin = String(w.get('termin') || '');
    z.entwurf.titel = String(w.get('titel') || '');
    z.entwurf.text = String(w.get('text') || '');
    z.entwurf.format = String(w.get('format') || '');
    z.entwurf.link = String(w.get('link') || '');
    z.entwurf.snap_typ = String(w.get('snap_typ') || z.entwurf.snap_typ || 'spotlight');
    z.entwurf.snap_tags = String(w.get('snap_tags') || '');
    z.entwurf.snap_link = String(w.get('snap_link') || '');
    z.entwurf.snap_sound = String(w.get('snap_sound') || '');
    z.entwurf.repost = !!form.querySelector('[name="repost"]')?.checked;
    z.entwurf.kanaele = [...form.querySelectorAll('[name="kanal"]:checked')].map((x) => String(x.value));
  }

  async function speichern(event) {
    event.preventDefault();
    formularLesen();
    const e = z.entwurf;
    if (!e.kanaele.length) return melde('Bitte mindestens einen Kanal wählen');
    const gewaehlt = e.kanaele.map((id) => kanal(id)).filter(Boolean);
    if (C().mischenVerboten(gewaehlt)) return melde('Main und Masse gehören nicht in denselben Entwurf.');
    if (gewaehlt.some((k) => C().kontoArtVon(k) !== e.konto_art)) return melde('Bitte nur Kanäle der gewählten Konto-Art nehmen.');
    const geplant = L().berlinIso(e.termin);
    if (!geplant) return melde('Termin fehlt');
    const db = client();
    const { data: { user } } = await db.auth.getUser();
    if (!user) return melde('Nicht angemeldet');
    const medien = [];
    const links = C().medienLinksAusText(e.link);
    if (!links.ok) return melde(links.grund);
    for (const url of links.urls) medien.push({ art: 'link', url, name: url });
    if (medien.length + z.dateien.length > 10) return melde('Höchstens 10 Medien je Beitrag.');
    for (const datei of z.dateien) {
      const endung = (datei.name.split('.').pop() || 'bin').toLowerCase().replace(/[^a-z0-9]/g, '') || 'bin';
      const pfad = `${user.id}/${crypto.randomUUID()}.${endung}`;
      const art = datei.type.startsWith('video') ? 'video' : 'bild';
      const { error } = await db.storage.from('posting-medien').upload(pfad, datei, { contentType: datei.type, upsert: false });
      if (error) return melde('Hochladen fehlgeschlagen: ' + error.message);
      medien.push({ art, pfad, name: datei.name });
    }
    const gruppe = e.kanaele.length > 1 ? crypto.randomUUID() : '';
    for (const id of e.kanaele) {
      const k = kanal(id);
      if (!k) continue;
      const zeile = {
        kanal_id: k.id, geplant_fuer: geplant, titel: e.titel.trim(), text: e.text, medien,
      };
      if (z.hatPipeline) {
        zeile.format = e.format || C().formatAus(k.plattform_code, medien, '');
        zeile.sprache = C().spracheFuer(k.marke, '');
        zeile.gruppe = gruppe;
        if (e.repost) zeile.repost_nach_tagen = 90;
      }
      if (k.plattform_code === 'snapchat') {
        zeile.zusatz = C().snapZusatzAus(e);
        if (z.hatPipeline && !e.format) zeile.format = e.snap_typ === 'story' ? 'Story' : 'Spotlight';
      }
      const { error } = await db.from('posting_beitraege').insert(zeile);
      if (error) return melde(error.message);
    }
    z.entwurf.text = ''; z.entwurf.titel = ''; z.entwurf.link = ''; z.dateien = []; z.entwurf.kanaele = [];
    z.zeigenForm = false;
    melde(e.kanaele.length > 1 ? 'Entwürfe gespeichert, einer je Kanal' : 'Entwurf gespeichert');
    await laden();
  }

  async function speichereBeitrag(id) {
    const b = beitrag(id);
    if (!b || !darfBearbeiten(b)) return;
    const titel = ($('#cmsTitelFeld') || {}).value || '';
    const text = ($('#cmsTextFeld') || {}).value || '';
    const lokal = ($('#cmsTerminFeld') || {}).value || '';
    const geplant = L().berlinIso(lokal);
    if (!geplant) return melde('Termin fehlt');
    await patch('posting_beitraege', id, { titel: titel.trim(), text, geplant_fuer: geplant });
    melde('Gespeichert');
    await laden();
  }

  async function freigeben(id) {
    await patch('posting_beitraege', id, L().freigabePatch());
    await laden();
  }
  async function ablehnen(id) {
    await patch('posting_beitraege', id, L().ablehnenPatch());
    await laden();
  }
  async function aenderung(id) {
    const text = prompt('Was soll geändert werden?');
    if (text == null) return;
    if (z.hatPipeline) await patch('posting_beitraege', id, { pipeline: 'entwurf', aenderung_notiz: text.trim() });
    else await patch('posting_beitraege', id, L().ablehnenPatch());
    await laden();
  }
  async function pipelineSetzen(id, stufe) {
    if (!z.hatPipeline) return melde('Dafür fehlt noch Migration 0027.');
    await patch('posting_beitraege', id, { pipeline: stufe });
    await laden();
  }
  async function repost(id) {
    const b = beitrag(id);
    if (!b) return;
    const geplant = C().plusTage(b.geplant_fuer, 90);
    const zeile = { kanal_id: b.kanal_id, geplant_fuer: geplant, titel: b.titel, text: b.text, medien: b.medien || [] };
    if (z.hatPipeline) {
      zeile.format = b.format || '';
      zeile.sprache = C().spracheFuer(b.marke, b.sprache);
      zeile.repost_von = b.id;
      zeile.repost_nach_tagen = 90;
    }
    const db = client();
    const { error } = await db.from('posting_beitraege').insert(zeile);
    if (error) return melde(error.message);
    if (z.hatPipeline) await patch('posting_beitraege', id, { repost_nach_tagen: 90 });
    melde('Repost als Entwurf angelegt. Er braucht wieder eine Freigabe.');
    await laden();
  }

  async function mediumAdresse(medium) {
    if (!medium) return '';
    if (medium.url && /^https:\/\//.test(medium.url)) return medium.url;
    if (!medium.pfad) return '';
    const da = signiert.get(medium.pfad);
    if (da && da.url) return da.url;
    await signiere([medium]);
    return (signiert.get(medium.pfad) || {}).url || '';
  }

  async function dateiLaden(url, name) {
    if (!url) return false;
    try {
      const res = await fetch(url);
      if (!res.ok) throw new Error('download');
      const blob = await res.blob();
      const href = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = href;
      a.download = name || 'medium';
      a.rel = 'noopener';
      document.body.append(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(href), 2000);
      return true;
    } catch {
      window.open(url, '_blank', 'noopener');
      return true;
    }
  }

  async function snapMediumLaden(beitragId, index) {
    const b = beitrag(beitragId);
    const liste = C().snapDownloads(b && b.medien);
    const medium = liste[index];
    if (!medium) return melde('Kein Medium an diesem Slot.');
    const url = await mediumAdresse(medium);
    if (!url) return melde('Download-Link nicht verfügbar.');
    await dateiLaden(url, medium.name);
    melde('Download gestartet');
  }

  async function snapEinKlick(id) {
    const b = beitrag(id);
    if (!b) return;
    const caption = C().snapCaptionText(b) || C().snapExportText(b, kanal(b.kanal_id));
    try { await navigator.clipboard.writeText(caption); }
    catch { melde('Caption konnte nicht kopiert werden'); }
    const liste = C().snapDownloads(b.medien);
    for (let i = 0; i < liste.length; i += 1) {
      const url = await mediumAdresse(liste[i]);
      if (url) await dateiLaden(url, liste[i].name);
    }
    if (z.hatMasse) await patch('posting_beitraege', id, { exportiert_am: new Date().toISOString() });
    melde(liste.length ? 'Caption kopiert und Download gestartet' : 'Caption kopiert');
    await laden();
  }

  async function snapAlsVeroeffentlicht(id) {
    const zeile = await patch('posting_beitraege', id, L().veroeffentlichtPatch('Von Hand als veröffentlicht markiert.'));
    if (!zeile) return;
    const db = client();
    if (db) {
      await db.from('posting_aufgaben').update({ status: 'erledigt' }).eq('beitrag_id', id).eq('status', 'offen');
    }
    await laden();
  }

  function schliessen() {
    z.wahl = null;
    z.kanalWahl = null;
    z.zeigenForm = false;
    zeichnen();
  }

  function verdrahten() {
    const form = $('#cmsForm');
    if (form) {
      form.onsubmit = speichern;
      form.querySelector('[name="marke"]').onchange = () => { formularLesen(); z.entwurf.kanaele = []; zeichnen(); };
      const art = form.querySelector('[name="konto_art"]');
      if (art) art.onchange = () => { formularLesen(); z.entwurf.kanaele = []; zeichnen(); };
    }
    const datei = $('#cmsDatei');
    if (datei) datei.onchange = () => { formularLesen(); z.dateien = [...datei.files]; zeichnen(); };
  }

  function globalVerdrahten() {
    const wechsel = (e) => {
      const b = e.target.closest('[data-v]');
      if (!b) return;
      z.ansicht = b.dataset.v === 'freigabe' ? 'queue' : b.dataset.v;
      z.zeigenForm = false;
      if (z.ansicht === 'planer') document.dispatchEvent(new CustomEvent('cms-planer'));
      const mehr = $('#cmsMehr');
      if (mehr) mehr.open = false;
      zeichnen();
    };
    $('#cmsNav')?.addEventListener('click', wechsel);
    $('#cmsUnter')?.addEventListener('click', wechsel);
    $('#cmsMarken')?.addEventListener('click', (e) => {
      const marke = e.target.closest('[data-marke]');
      if (!marke) return;
      z.f.marke = marke.dataset.marke;
      zeichnen();
    });
    $('#cmsKpis')?.addEventListener('click', (e) => {
      const marke = e.target.closest('[data-marke]');
      if (marke) { z.f.marke = marke.dataset.marke; return zeichnen(); }
      const kpi = e.target.closest('[data-kpi]');
      if (!kpi) return;
      z.ansicht = kpi.dataset.kpi === 'queue' ? 'queue' : kpi.dataset.kpi;
      if (kpi.dataset.kpiArt === 'offen') z.queueTab = 'freigabe';
      z.zeigenForm = false;
      zeichnen();
    });
    const aktion = async (e) => {
      if (e.target.closest('[data-zu]')) return schliessen();
      const marke = e.target.closest('[data-marke]');
      if (marke && e.currentTarget.id === 'cms') { z.f.marke = marke.dataset.marke; return zeichnen(); }
      const queue = e.target.closest('[data-queue]');
      if (queue) { z.queueTab = queue.dataset.queue; return zeichnen(); }
      const kal = e.target.closest('[data-kal]');
      if (kal) { z.kalenderArt = kal.dataset.kal; return zeichnen(); }
      const snap1 = e.target.closest('[data-snap1]');
      if (snap1) { e.preventDefault(); await snapEinKlick(+snap1.dataset.snap1); return; }
      const snapDl = e.target.closest('[data-snapdl]');
      if (snapDl) { e.preventDefault(); await snapMediumLaden(+snapDl.dataset.snapdl, +snapDl.dataset.snapdli); return; }
      const snap = e.target.closest('[data-snap]');
      if (snap) {
        const b = beitrag(+snap.dataset.snap);
        const k = b ? kanal(b.kanal_id) : null;
        try {
          await navigator.clipboard.writeText(C().snapExportText(b || {}, k));
          melde(snap.dataset.snaptyp === 'story' ? 'Story-Text kopiert' : 'Spotlight-Text kopiert');
        } catch { melde('Kopieren nicht möglich'); }
        return;
      }
      const snapEx = e.target.closest('[data-snapexport]');
      if (snapEx) {
        if (!z.hatMasse) return melde('Dafür fehlt noch Migration 0030.');
        await patch('posting_beitraege', +snapEx.dataset.snapexport, { exportiert_am: new Date().toISOString() });
        return laden();
      }
      const woche = e.target.closest('[data-woche]');
      if (woche) {
        const n = +woche.dataset.woche;
        if (n === 0) z.woche = z.kalenderArt === 'monat' ? monatStart(heuteKey()) : montag(heuteKey());
        else if (z.kalenderArt === 'monat') {
          const [y, m] = (z.woche || heuteKey()).split('-').map(Number);
          const d = new Date(Date.UTC(y, m - 1 + (n > 0 ? 1 : -1), 1, 12));
          z.woche = d.toISOString().slice(0, 10);
        } else z.woche = plus(z.woche || montag(heuteKey()), n);
        return zeichnen();
      }
      const kanalKlick = e.target.closest('[data-kanal]');
      if (kanalKlick) { z.kanalWahl = +kanalKlick.dataset.kanal; z.wahl = null; z.zeigenForm = false; return zeichnen(); }
      const slideZu = e.target.closest('[data-slide-zu]');
      if (slideZu) { z.slide = +slideZu.dataset.slideZu || 0; return zeichnen(); }
      const slide = e.target.closest('[data-slide]');
      if (slide) {
        const b = beitrag(z.wahl);
        const plan = b ? C().medienVorschau(b.medien, mediumUrl) : { slides: [] };
        const n = (plan.slides || []).length || 1;
        z.slide = (z.slide + (+slide.dataset.slide || 0) + n) % n;
        return zeichnen();
      }
      const revKopie = e.target.closest('[data-rev-kopie]');
      if (revKopie) {
        const b = beitrag(+revKopie.dataset.revKopie);
        const ok = await kopiereText((b && b.aenderung_notiz) || '');
        melde(ok ? 'Feedback kopiert' : 'Kopieren nicht möglich');
        return;
      }
      const revJson = e.target.closest('[data-rev-json]');
      if (revJson) {
        const liste = Rev() ? Rev().revisionListe(z.beitraege, z.kanaele, { bereich: 'ueberarbeitung', hatPipeline: z.hatPipeline }) : [];
        const eintrag = liste.find((x) => String(x.id) === String(revJson.dataset.revJson));
        const blob = new Blob([JSON.stringify(eintrag || {}, null, 2)], { type: 'application/json' });
        const a = document.createElement('a');
        const href = URL.createObjectURL(blob);
        a.href = href;
        a.download = 'revision-' + revJson.dataset.revJson + '.json';
        a.click();
        setTimeout(() => URL.revokeObjectURL(href), 10000);
        melde('JSON exportiert');
        return;
      }
      const wahl = e.target.closest('[data-wahl]');
      if (wahl && wahl.dataset.wahl) { z.wahl = +wahl.dataset.wahl; z.slide = 0; z.kanalWahl = null; z.zeigenForm = false; return zeichnen(); }
      const speichernBtn = e.target.closest('[data-speichern]');
      if (speichernBtn) return speichereBeitrag(+speichernBtn.dataset.speichern);
      const frei = e.target.closest('[data-frei]');
      if (frei) return freigeben(+frei.dataset.frei);
      const nein = e.target.closest('[data-nein]');
      if (nein) return ablehnen(+nein.dataset.nein);
      const aend = e.target.closest('[data-aenderung]');
      if (aend) return aenderung(+aend.dataset.aenderung);
      const pipe = e.target.closest('[data-pipe]');
      if (pipe) return pipelineSetzen(+pipe.dataset.pipe, pipe.dataset.stufe);
      const zur = e.target.closest('[data-zurueck]');
      if (zur) { await patch('posting_beitraege', +zur.dataset.zurueck, { freigabe: 'offen' }); return laden(); }
      const rp = e.target.closest('[data-repost]');
      if (rp) return repost(+rp.dataset.repost);
      const online = e.target.closest('[data-online]');
      if (online) {
        if (!confirm('Als veröffentlicht markieren? Es wird nichts an eine Plattform gesendet.')) return;
        await snapAlsVeroeffentlicht(+online.dataset.online);
        return;
      }
      const kopie = e.target.closest('[data-kopie]');
      if (kopie) {
        const a = z.aufgaben.find((x) => String(x.id) === kopie.dataset.kopie);
        try { await navigator.clipboard.writeText(L().kopiertext(a || {}, [])); melde('Text kopiert'); }
        catch { melde('Kopieren nicht möglich'); }
        return;
      }
      const cloudLauf = e.target.closest('#cloudLauf');
      if (cloudLauf) {
        const db = client();
        try {
          const { error } = await db.functions.invoke('cloud-automatik', { method: 'POST' });
          if (error) melde(error.message || 'Cloud-Lauf nicht erreichbar. Function deployen und Token setzen.');
          else melde('Cloud-Lauf angestoßen');
          await laden();
        } catch (err) {
          melde((err && err.message) || 'Cloud-Lauf nicht erreichbar');
        }
        return;
      }
      const erl = e.target.closest('[data-erledigt]');
      if (erl) { await patch('posting_aufgaben', +erl.dataset.erledigt, { status: 'erledigt' }); return laden(); }
      const best = e.target.closest('[data-best]');
      if (best) {
        if (!confirm('Konto als bestätigt merken? Automatisch posten bleibt aus, bis du es einschaltest.')) return;
        await patch('posting_kanaele', +best.dataset.best, { bestaetigt: true });
        return laden();
      }
    };
    $('#cms')?.addEventListener('click', aktion);
    $('#cmsSchublade')?.addEventListener('click', aktion);
    $('#cmsSchubladeHinter')?.addEventListener('click', schliessen);
    const aenderungFeld = async (e) => {
      const f = e.target.closest('[data-f]');
      if (f) { z.f[f.dataset.f] = f.value; return zeichnen(); }
      const an = e.target.closest('[data-anschluss]');
      if (an) { await patch('posting_kanaele', +an.dataset.anschluss, { anschluss: an.value }); return laden(); }
      const au = e.target.closest('[data-auto]');
      if (au) { await patch('posting_kanaele', +au.dataset.auto, { automatisch: au.checked }); return laden(); }
    };
    $('#cms')?.addEventListener('change', aenderungFeld);
    $('#cmsSchublade')?.addEventListener('change', aenderungFeld);
    $('#q')?.addEventListener('input', (e) => {
      if (z.ansicht === 'planer') return;
      z.f.q = e.target.value.trim();
      zeichnen();
    });
    $('#cmsNeuKopf')?.addEventListener('click', () => { z.zeigenForm = true; z.wahl = null; z.kanalWahl = null; zeichnen(); });
    $('#neuladenCms')?.addEventListener('click', () => laden());
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && (z.wahl || z.kanalWahl || z.zeigenForm) && z.ansicht !== 'planer') schliessen();
    });
  }

  async function start() {
    z.ansicht = lesenAnsicht();
    const q = new URLSearchParams(location.search);
    for (const k of Object.keys(z.f)) if (q.get(k)) z.f[k] = q.get(k).slice(0, 80);
    if (z.f.marke && Rev()) {
      const norm = Rev().markeNorm(z.f.marke);
      if (norm) z.f.marke = norm;
    }
    globalVerdrahten();
    zeichnen();
    await laden();
  }

  window.Cms = { start, laden, zeigen: zeichnen, stand: () => z };
  document.addEventListener('cms-bereit', () => { start(); });
})();
