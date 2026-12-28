/* Posting im Cockpit: Kanäle, Planung, Freigabe, Aufgaben von Hand.
   Die Content-Seite (/content) und der Mac-Abgleich bleiben daneben. Nichts wird hier veröffentlicht:
   Freigeben schreibt nur den Status, der Publisher läuft getrennt und ohne Zugangsdaten nicht.
   Werte aus der Datenbank laufen durch PostingLogik.escapeHtml. */
(function () {
  'use strict';
  const L = () => window.PostingLogik;
  const REITER = [['kanaele', 'Kanäle'], ['planung', 'Planung'], ['freigabe', 'Freigabe'], ['aufgaben', 'Aufgaben']];
  const ui = {
    reiter: 'kanaele',
    marke: '',
    code: '',
    suche: '',
    erledigte: false,
    entwurf: { marke: 'brand-a', kanal_id: '', termin: '', titel: '', text: '', link: '', subreddit: '', board_id: '' },
    dateien: [],
  };
  let wurzel = null;
  let kanaele = [];
  let beitraege = [];
  let aufgaben = [];
  let geladen = false;
  let laedt = false;
  let fehlt = false;
  let fehler = '';
  let zahl = 0;

  const h = (s) => L().escapeHtml(s);
  const melde = (m) => (typeof toast === 'function' ? toast(m) : alert(m));
  const client = () => (typeof sb !== 'undefined' ? sb : null);

  function vorschlagTermin() {
    const morgen = new Date(Date.now() + 24 * 60 * 60 * 1000);
    const tag = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Europe/Berlin', year: 'numeric', month: '2-digit', day: '2-digit',
    }).format(morgen);
    return tag + 'T18:00';
  }
  if (!ui.entwurf.termin) ui.entwurf.termin = vorschlagTermin();

  function kanal(id) { return kanaele.find((k) => String(k.id) === String(id)); }
  function beitrag(id) { return beitraege.find((b) => String(b.id) === String(id)); }

  function gefiltert() {
    const q = ui.suche.trim().toLowerCase();
    return kanaele.filter((k) => {
      if (ui.marke && k.marke !== ui.marke) return false;
      if (ui.code && k.plattform_code !== ui.code) return false;
      if (!q) return true;
      return `${k.handle} ${k.plattform} ${k.marke} ${k.url}`.toLowerCase().includes(q);
    });
  }

  function formularLesen() {
    if (!wurzel) return;
    const form = wurzel.querySelector('#poForm');
    if (!form) return;
    const w = new FormData(form);
    ui.entwurf = {
      marke: String(w.get('marke') || 'brand-a'),
      kanal_id: String(w.get('kanal_id') || ''),
      termin: String(w.get('termin') || ''),
      titel: String(w.get('titel') || ''),
      text: String(w.get('text') || ''),
      link: String(w.get('link') || ''),
      subreddit: String(w.get('subreddit') || ''),
      board_id: String(w.get('board_id') || ''),
    };
  }

  function optionen(liste, wert, leer) {
    const kopf = leer ? `<option value="">${h(leer)}</option>` : '';
    return kopf + liste.map(([v, n]) => `<option value="${h(v)}"${String(v) === String(wert) ? ' selected' : ''}>${h(n)}</option>`).join('');
  }

  function statusBadge(status) {
    return `<span class="ck-st po-${h(status)}">${h(L().STATUS[status] || status)}</span>`;
  }

  function medienListe(medien) {
    const liste = Array.isArray(medien) ? medien : [];
    if (!liste.length) return '<p class="ck-sub">Keine Medien.</p>';
    return '<ul class="po-medien">' + liste.map((m) => {
      const name = m.name || m.pfad || m.url || 'Medium';
      const extra = m.url ? ` <a href="${h(m.url)}" target="_blank" rel="noopener">öffnen</a>` : '';
      const hatHttps = m.url && /^https:\/\//.test(String(m.url));
      const knopf = m.pfad && !hatHttps ? ` <button type="button" class="tbtn mini" data-pfad="${h(m.pfad)}">Link holen</button>` : '';
      return `<li>${h(m.art || 'datei')}: ${h(name)}${extra}${knopf}</li>`;
    }).join('') + '</ul>';
  }

  function wegHinweis(k) {
    if (!k) return '';
    if (L().gehtAnPublisher(k)) {
      return k.anschluss === 'bereit'
        ? 'Nach der Freigabe wartet der Beitrag auf den Publisher.'
        : 'Nach der Freigabe wartet der Beitrag. Gesendet wird erst, wenn der Kanal auf Bereit steht und die Zugangsdaten auf dem Server liegen.';
    }
    if (k.veroeffentlichung === 'official_api' && !k.bestaetigt) return 'Konto noch nicht bestätigt. Nach der Freigabe entsteht eine Aufgabe.';
    if (k.veroeffentlichung === 'official_api_limited') return 'Eingeschränkte Schnittstelle. Nach der Freigabe entsteht eine Aufgabe.';
    if (k.veroeffentlichung === 'manual') return 'Keine Schnittstelle. Nach der Freigabe entsteht eine Aufgabe zum Kopieren.';
    return 'Automatik ist aus. Nach der Freigabe entsteht eine Aufgabe.';
  }

  function kopf() {
    const tabs = REITER.map(([k, n]) => `<button type="button" class="po-tab${ui.reiter === k ? ' on' : ''}" data-po="${k}">${n}</button>`).join('');
    return `<div class="po-sub" role="tablist">${tabs}</div>`;
  }

  function einrichtung() {
    return `<div class="ck-karte ck-einrichtung"><h2>Posten einrichten</h2>
      <p>In der Datenbank fehlen noch die Tabellen für die Posting-Planung. Die Content-Seite und der Mac-Abgleich laufen davon unabhängig weiter.</p>
      <ol>
        <li>Supabase öffnen, Supabase-Projekt, links <b>SQL Editor</b>.</li>
        <li><span class="mono">supabase/schema.sql</span> einfügen und <b>Run</b> drücken.</li>
        <li>Direkt danach <span class="mono">0023_selbsttest.sql</span>. Erwartet wird „ALLE PRUEFUNGEN BESTANDEN“.</li>
        <li>Diese Seite neu laden.</li>
      </ol>
      <p class="ck-sub">Der Publisher postet auch danach nicht, solange kein Kanal auf Bereit steht und keine Zugangsdatei liegt. Siehe <span class="mono">publisher/LIESMICH.md</span>.</p></div>`;
  }

  function kanaeleHtml() {
    const codes = [...new Set(kanaele.map((k) => k.plattform_code))].sort();
    const liste = gefiltert();
    const zeilen = liste.map((k) => {
      const auto = k.veroeffentlichung === 'official_api'
        ? `<label class="ck-check"><input type="checkbox" data-auto="${k.id}"${k.automatisch ? ' checked' : ''}${k.bestaetigt ? '' : ' disabled'}> automatisch</label>`
        : '<span class="ck-sub">von Hand</span>';
      const anschluss = k.veroeffentlichung === 'official_api'
        ? `<select data-anschluss="${k.id}" data-sofort="1">${optionen([['aus', 'Aus'], ['bereit', 'Bereit']], k.anschluss)}</select>`
        : '<span class="ck-sub">Aus</span>';
      const bestaetigen = k.bestaetigt ? '' : ` <button type="button" class="tbtn mini" data-bestaetigen="${k.id}">Konto bestätigen</button>`;
      const link = k.url ? `<a href="${h(k.url)}" target="_blank" rel="noopener">${h(k.handle)}</a>` : h(k.handle);
      return `<tr><td>${h(k.marke)}</td><td>${h(k.plattform)}</td><td>${link}</td><td>${h(L().VERO[k.veroeffentlichung] || k.veroeffentlichung)}</td><td>${anschluss}</td><td>${auto}${bestaetigen}</td><td class="ck-sub">${h(k.hinweis)}</td></tr>`;
    }).join('');
    const zaehlung = `${kanaele.length} Kanäle, ${kanaele.filter((k) => k.veroeffentlichung === 'manual').length} davon von Hand`;
    return `<div class="ck-leiste">
        <label class="ck-feld"><span class="lbl">Marke</span><select id="poMarke" data-sofort="1">${optionen(L().MARKEN.map((m) => [m, m]), ui.marke, 'alle')}</select></label>
        <label class="ck-feld"><span class="lbl">Plattform</span><select id="poCode" data-sofort="1">${optionen(codes.map((c) => [c, L().PLATTFORM[c] || c]), ui.code, 'alle')}</select></label>
        <label class="ck-feld"><span class="lbl">Suche</span><input id="poSuche" type="search" value="${h(ui.suche)}" placeholder="Handle oder Plattform"></label>
        <span class="ck-sub">${h(zaehlung)}. Anschluss „Bereit“ schaltet noch nichts scharf, solange die Zugangsdatei fehlt.</span>
      </div>
      <div class="ck-karte ck-scroll"><table class="ck-tab-t"><thead><tr><th>Marke</th><th>Plattform</th><th>Konto</th><th>Weg</th><th>Anschluss</th><th>Automatik</th><th>Hinweis</th></tr></thead>
      <tbody>${zeilen || '<tr><td colspan="7" class="ck-sub">Keine Kanäle für diesen Filter.</td></tr>'}</tbody></table></div>`;
  }

  function formularHtml() {
    const e = ui.entwurf;
    const passende = kanaele.filter((k) => k.marke === e.marke && k.aktiv !== false);
    const gewaehlt = kanal(e.kanal_id);
    const code = gewaehlt ? gewaehlt.plattform_code : '';
    const extra = code === 'reddit'
      ? `<label class="ck-feld"><span class="lbl">Subreddit</span><input name="subreddit" value="${h(e.subreddit)}" placeholder="ohne r/"></label>`
      : '<input type="hidden" name="subreddit" value="">';
    const board = code === 'pinterest'
      ? `<label class="ck-feld"><span class="lbl">Pinterest-Board</span><input name="board_id" value="${h(e.board_id)}" placeholder="board_id"></label>`
      : '<input type="hidden" name="board_id" value="">';
    const dateiText = ui.dateien.length ? ui.dateien.map((d) => d.name).join(', ') : 'noch keine Datei';
    return `<form id="poForm" class="po-form">
        <label class="ck-feld"><span class="lbl">Marke</span><select name="marke" data-sofort="1">${optionen(L().MARKEN.map((m) => [m, m]), e.marke)}</select></label>
        <label class="ck-feld"><span class="lbl">Kanal</span><select name="kanal_id" data-sofort="1">${optionen(passende.map((k) => [k.id, `${k.plattform} · ${k.handle}`]), e.kanal_id, 'Kanal wählen')}</select></label>
        <label class="ck-feld"><span class="lbl">Termin (Berlin)</span><input name="termin" type="datetime-local" value="${h(e.termin)}" required></label>
        <label class="ck-feld"><span class="lbl">Titel</span><input name="titel" value="${h(e.titel)}" maxlength="300"></label>
        ${extra}${board}
        <label class="ck-feld breit"><span class="lbl">Text</span><textarea class="po-text" name="text" maxlength="10000">${h(e.text)}</textarea></label>
        <label class="ck-feld breit"><span class="lbl">Öffentliche Medien-Links</span><textarea name="link" rows="3" placeholder="https://&#10;ein Link je Zeile, 2 bis 10 Bilder für ein Instagram-Karussell">${h(e.link)}</textarea></label>
        <div class="ck-feld"><span class="lbl">Datei aus dem Speicher</span><label class="tbtn" for="poDatei">Datei wählen</label><input id="poDatei" class="po-datei" type="file" accept="image/jpeg,image/png,image/webp,video/mp4" multiple><span class="ck-sub">${h(dateiText)}</span></div>
        <div class="breit"><button type="submit" class="tbtn accent">Entwurf speichern</button>
          <span class="ck-sub">${h(wegHinweis(gewaehlt) || 'Zuerst einen Kanal wählen. Zeit ist Berliner Zeit.')}</span></div>
      </form>`;
  }

  function planungHtml() {
    const zeilen = [...beitraege].sort((a, b) => String(a.geplant_fuer).localeCompare(String(b.geplant_fuer))).map((b) => {
      const k = kanal(b.kanal_id);
      const knoepfe = [];
      if (b.status === 'fehlgeschlagen') knoepfe.push(`<button type="button" class="tbtn mini" data-nochmal="${b.id}">Nochmal freigeben</button>`);
      if (['freigegeben', 'fehlgeschlagen', 'manuell'].includes(b.status)) {
        knoepfe.push(`<button type="button" class="tbtn mini" data-aufgabe="${b.id}">Zur Aufgabe</button>`);
        knoepfe.push(`<button type="button" class="tbtn mini" data-online="${b.id}">Als veröffentlicht markieren</button>`);
      }
      if (b.status === 'entwurf') knoepfe.push(`<button type="button" class="tbtn mini" data-loeschen="${b.id}">Entwurf löschen</button>`);
      return `<tr><td>${h(L().formatBerlin(b.geplant_fuer))}</td><td>${h(b.marke)}</td><td>${h(k ? k.plattform : b.plattform_code)}<span class="ck-sub">${h(k ? k.handle : '')}</span></td><td>${statusBadge(b.status)}</td><td>${h(b.titel || (b.text || '').slice(0, 80))}</td><td>${h(b.ergebnis)}</td><td>${knoepfe.join(' ')}</td></tr>`;
    }).join('');
    return `<div class="ck-karte"><h3>Neuer Entwurf</h3>${formularHtml()}</div>
      <div class="ck-karte ck-scroll"><table class="ck-tab-t"><thead><tr><th>Termin</th><th>Marke</th><th>Kanal</th><th>Status</th><th>Text</th><th>Hinweis</th><th></th></tr></thead>
      <tbody>${zeilen || '<tr><td colspan="7" class="ck-sub">Noch keine Entwürfe.</td></tr>'}</tbody></table></div>`;
  }

  function freigabeHtml() {
    const offen = beitraege.filter((b) => b.status === 'entwurf' || b.status === 'abgelehnt');
    if (!offen.length) return '<div class="ck-karte"><p class="ck-sub">Nichts wartet auf eine Freigabe.</p></div>';
    return offen.map((b) => {
      const k = kanal(b.kanal_id);
      return `<div class="ck-karte"><div class="ck-kartenkopf"><h3>${h(b.titel || (k ? k.handle : 'Beitrag'))}</h3>${statusBadge(b.status)}</div>
        <p class="ck-sub">${h(b.marke)} · ${h(k ? k.plattform : '')} · ${h(k ? k.handle : '')} · ${h(L().formatBerlin(b.geplant_fuer))}</p>
        <pre class="po-kopie">${h(b.text)}</pre>
        ${medienListe(b.medien)}
        <p class="ck-sub">${h(wegHinweis(k))}</p>
        <div class="ck-leiste">${b.status === 'entwurf' ? `<button type="button" class="tbtn accent" data-freigeben="${b.id}">Freigeben</button>` : ''}
          ${b.status === 'entwurf' ? `<button type="button" class="tbtn" data-ablehnen="${b.id}">Ablehnen</button>` : ''}
          ${b.status === 'abgelehnt' ? `<button type="button" class="tbtn" data-entwurf="${b.id}">Zurück in den Entwurf</button>` : ''}</div></div>`;
    }).join('');
  }

  function snapDownloadsHtml(b) {
    const liste = L().snapDownloads(b && b.medien);
    if (!liste.length) return '<p class="ck-sub">Kein Medium zum Herunterladen.</p>';
    return '<div class="ck-leiste">' + liste.map((m, i) =>
      `<a class="tbtn mini" href="${h(m.url || '#')}" download="${h(m.name)}" data-snapdl="${b.id}" data-snapdli="${i}">${h(m.name)} herunterladen</a>`
    ).join('') + '</div>';
  }

  function snapKarte(b, aufgabe) {
    const k = kanal(b.kanal_id);
    const caption = L().snapCaptionText(b) || L().kopiertext(b, []);
    return `<div class="ck-karte po-snap"><div class="ck-kartenkopf"><h3>${h(b.titel || (k ? k.handle : 'Snapchat'))}</h3>${statusBadge(b.status)}</div>
      <p class="ck-sub">${h(k ? k.marke : b.marke)} · Snapchat · ${h(k ? k.handle : 'brand-b')} · ${h(L().formatBerlin(b.geplant_fuer))}${b.exportiert_am ? ' · exportiert ' + h(L().formatBerlin(b.exportiert_am)) : ''}</p>
      <pre class="po-kopie">${h(caption)}</pre>
      ${medienListe(b.medien)}
      ${snapDownloadsHtml(b)}
      <div class="ck-leiste">
        <button type="button" class="tbtn accent" data-snap1="${b.id}">1-Klick-Export</button>
        <a class="tbtn" href="https://profile.snapchat.com" target="_blank" rel="noopener">profile.snapchat.com</a>
        ${b.status !== 'veroeffentlicht' ? `<button type="button" class="tbtn" data-online="${b.id}">Als veröffentlicht markieren</button>` : ''}
        ${aufgabe && aufgabe.status === 'offen' ? `<button type="button" class="tbtn" data-erledigt="${aufgabe.id}">Aufgabe erledigt</button>` : ''}
      </div></div>`;
  }

  function aufgabenHtml() {
    const snapSlots = beitraege.filter((b) => b.plattform_code === 'snapchat' && b.freigabe === 'freigegeben' && b.status !== 'veroeffentlicht' && b.status !== 'abgelehnt');
    const snapIds = new Set(snapSlots.map((b) => String(b.id)));
    const liste = aufgaben.filter((a) => ui.erledigte || a.status === 'offen').filter((a) => {
      const b = beitrag(a.beitrag_id);
      if (b && snapIds.has(String(b.id))) return false;
      return !b || b.status !== 'abgelehnt';
    });
    const snapKarten = snapSlots.map((b) => snapKarte(b, aufgaben.find((a) => String(a.beitrag_id) === String(b.id)))).join('');
    const karten = liste.map((a) => {
      const b = beitrag(a.beitrag_id);
      const k = b ? kanal(b.kanal_id) : null;
      const faellig = a.geplant_fuer && new Date(a.geplant_fuer) <= new Date() ? ' fällig' : '';
      return `<div class="ck-karte"><div class="ck-kartenkopf"><h3>${h(a.titel || (k ? k.handle : 'Aufgabe'))}</h3><span class="ck-st">${a.status === 'erledigt' ? 'Erledigt' : 'Offen'}</span></div>
        <p class="ck-sub">${h(k ? k.marke : '')} · ${h(k ? k.plattform : '')} · ${h(k ? k.handle : '')} · ${h(L().formatBerlin(a.geplant_fuer))}${h(faellig)}</p>
        <pre class="po-kopie">${h(L().kopiertext(a, []))}</pre>
        ${medienListe(a.medien)}
        <div class="ck-leiste"><button type="button" class="tbtn" data-kopieren="${a.id}">Text kopieren</button>
          ${a.status === 'offen' ? `<button type="button" class="tbtn accent" data-erledigt="${a.id}">Erledigt</button>` : ''}</div></div>`;
    }).join('');
    return `<div class="ck-leiste"><label class="ck-check"><input type="checkbox" id="poErledigt" data-sofort="1"${ui.erledigte ? ' checked' : ''}> erledigte zeigen</label>
        <span class="ck-sub">Snapchat: 1-Klick-Export kopiert Caption und CTA und lädt das Medium. Andere Plattformen ohne Schnittstelle bleiben Aufgaben zum Kopieren. Gesendet wird hier nichts.</span></div>
      ${snapKarten}
      ${karten || (snapKarten ? '' : '<div class="ck-karte"><p class="ck-sub">Keine offenen Aufgaben.</p></div>')}`;
  }

  function html() {
    if (fehler && !kanaele.length && !fehlt) return `<div class="ck-karte"><p>Fehler beim Laden: ${h(fehler)}</p></div>`;
    if (fehlt) return einrichtung();
    const inhalt = { kanaele: kanaeleHtml, planung: planungHtml, freigabe: freigabeHtml, aufgaben: aufgabenHtml }[ui.reiter]();
    return `<p class="ck-sub po-einleitung">Die gemeinsame Ansicht ist das <a href="/content?v=freigabe">CMS</a>. Hier bleibt die bisherige Posten-Ansicht. Nichts geht raus, bevor es freigegeben ist.</p>${kopf()}${inhalt}`;
  }

  function zeichnen() {
    if (!wurzel) return;
    formularLesen();
    const doc = new DOMParser().parseFromString(`<body>${html()}</body>`, 'text/html');
    wurzel.replaceChildren(...doc.body.childNodes);
    verdrahten();
  }

  async function laden() {
    const db = client();
    if (!db) { fehler = 'Keine Verbindung'; zeichnen(); return; }
    if (laedt) return;
    laedt = true;
    fehler = '';
    try {
      const [k, b, a] = await Promise.all([
        db.from('posting_kanaele').select('id,schluessel,marke,plattform,plattform_code,handle,url,quelle,veroeffentlichung,hinweis,aktiv,anschluss,automatisch,bestaetigt').order('marke').order('plattform'),
        db.from('posting_beitraege').select('id,kanal_id,marke,plattform_code,geplant_fuer,status,freigabe,titel,text,medien,zusatz,ergebnis,extern_id,exportiert_am').order('geplant_fuer').limit(500),
        db.from('posting_aufgaben').select('id,beitrag_id,status,titel,text,medien,geplant_fuer,notiz,erledigt_am').order('geplant_fuer').limit(500),
      ]);
      let beitraegeRoh = b;
      if (b.error && /exportiert_am/i.test(b.error.message || '')) {
        beitraegeRoh = await db.from('posting_beitraege').select('id,kanal_id,marke,plattform_code,geplant_fuer,status,freigabe,titel,text,medien,zusatz,ergebnis,extern_id').order('geplant_fuer').limit(500);
      }
      const meldung = (k.error || beitraegeRoh.error || a.error || {}).message || '';
      if (/does not exist|could not find the table|schema cache/i.test(meldung)) {
        fehlt = true; kanaele = []; beitraege = []; aufgaben = []; zahl = 0;
      } else if (k.error || beitraegeRoh.error || a.error) {
        throw k.error || beitraegeRoh.error || a.error;
      } else {
        fehlt = false;
        kanaele = k.data || [];
        beitraege = beitraegeRoh.data || [];
        aufgaben = a.data || [];
        zahl = beitraege.filter((x) => x.status === 'entwurf').length + aufgaben.filter((x) => x.status === 'offen').length;
        geladen = true;
      }
    } catch (e) {
      fehler = (e && e.message) || String(e);
    } finally {
      laedt = false;
      zeichnen();
      badge();
    }
  }

  function badge() {
    const knopf = document.querySelector('.ck-tab[data-tab="posten"]');
    if (!knopf) return;
    let s = knopf.querySelector('.ck-anzahl');
    if (!zahl) { if (s) s.remove(); return; }
    if (!s) {
      s = document.createElement('span');
      s.className = 'ck-anzahl';
      knopf.append(' ', s);
    }
    s.textContent = String(zahl);
  }

  async function patch(tabelle, id, felder) {
    const db = client();
    const { data, error } = await db.from(tabelle).update(felder).eq('id', id).select();
    if (error) { melde(error.message); return null; }
    return data && data[0];
  }

  async function speichern(event) {
    event.preventDefault();
    formularLesen();
    const e = ui.entwurf;
    const k = kanal(e.kanal_id);
    if (!k) return melde('Bitte einen Kanal wählen');
    const geplant = L().berlinIso(e.termin);
    if (!geplant) return melde('Termin fehlt');
    const medien = [];
    const links = L().medienLinksAusText(e.link);
    if (!links.ok) return melde(links.grund);
    for (const url of links.urls) medien.push({ art: 'link', url, name: url });
    if (medien.length + ui.dateien.length > 10) return melde('Höchstens 10 Medien je Beitrag.');
    const db = client();
    const { data: { user } } = await db.auth.getUser();
    if (!user) return melde('Nicht angemeldet');
    for (const datei of ui.dateien) {
      const endung = (datei.name.split('.').pop() || 'bin').toLowerCase().replace(/[^a-z0-9]/g, '') || 'bin';
      const pfad = `${user.id}/${crypto.randomUUID()}.${endung}`;
      const art = datei.type.startsWith('video') ? 'video' : 'bild';
      const { error } = await db.storage.from('posting-medien').upload(pfad, datei, { contentType: datei.type, upsert: false });
      if (error) return melde('Hochladen fehlgeschlagen: ' + error.message);
      medien.push({ art, pfad, name: datei.name });
    }
    const zusatz = {};
    if (k.plattform_code === 'reddit' && e.subreddit.trim()) zusatz.subreddit = e.subreddit.trim().replace(/^r\//, '');
    if (k.plattform_code === 'pinterest' && e.board_id.trim()) zusatz.board_id = e.board_id.trim();
    const { error } = await db.from('posting_beitraege').insert({
      kanal_id: k.id, geplant_fuer: geplant, titel: e.titel.trim(), text: e.text, medien, zusatz,
    }).select();
    if (error) return melde(error.message);
    ui.entwurf.text = '';
    ui.entwurf.titel = '';
    ui.entwurf.link = '';
    ui.dateien = [];
    melde('Entwurf gespeichert');
    await laden();
  }

  async function kopiere(text) {
    try {
      await navigator.clipboard.writeText(text);
      melde('Text kopiert');
    } catch {
      melde('Kopieren nicht möglich, Text ist markiert');
    }
  }

  async function mediumLink(pfad) {
    const db = client();
    const { data, error } = await db.storage.from('posting-medien').createSignedUrl(pfad, 3600);
    if (error || !data || !data.signedUrl) return melde('Link nicht verfügbar');
    await kopiere(data.signedUrl);
  }

  async function snapMediumUrl(medium) {
    if (!medium) return '';
    if (medium.url) return medium.url;
    if (!medium.pfad) return '';
    const db = client();
    if (!db) return '';
    const { data, error } = await db.storage.from('posting-medien').createSignedUrl(medium.pfad, 3600);
    if (error || !data || !data.signedUrl) return '';
    return data.signedUrl;
  }

  async function snapDateiLaden(url, name) {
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
    } catch {
      window.open(url, '_blank', 'noopener');
    }
  }

  function verdrahten() {
    if (!wurzel) return;
    wurzel.querySelectorAll('[data-po]').forEach((b) => (b.onclick = () => { ui.reiter = b.dataset.po; zeichnen(); }));
    const marke = wurzel.querySelector('#poMarke');
    if (marke) marke.onchange = () => { ui.marke = marke.value; zeichnen(); };
    const code = wurzel.querySelector('#poCode');
    if (code) code.onchange = () => { ui.code = code.value; zeichnen(); };
    const suche = wurzel.querySelector('#poSuche');
    if (suche) suche.oninput = () => {
      ui.suche = suche.value;
      const pos = suche.selectionStart;
      zeichnen();
      const neu = wurzel.querySelector('#poSuche');
      if (neu) { neu.focus(); neu.setSelectionRange(pos, pos); }
    };
    const erl = wurzel.querySelector('#poErledigt');
    if (erl) erl.onchange = () => { ui.erledigte = erl.checked; zeichnen(); };
    const form = wurzel.querySelector('#poForm');
    if (form) {
      form.onsubmit = speichern;
      form.querySelector('[name="marke"]').onchange = () => { formularLesen(); ui.entwurf.kanal_id = ''; zeichnen(); };
      const kanalWahl = form.querySelector('[name="kanal_id"]');
      if (kanalWahl) kanalWahl.onchange = () => { formularLesen(); zeichnen(); };
    }
    const datei = wurzel.querySelector('#poDatei');
    if (datei) datei.onchange = () => { ui.dateien = [...datei.files]; zeichnen(); };
    wurzel.querySelectorAll('[data-anschluss]').forEach((s) => (s.onchange = async () => {
      const zeile = await patch('posting_kanaele', +s.dataset.anschluss, { anschluss: s.value });
      if (zeile) { const k = kanal(zeile.id); if (k) Object.assign(k, zeile); }
    }));
    wurzel.querySelectorAll('[data-auto]').forEach((s) => (s.onchange = async () => {
      const zeile = await patch('posting_kanaele', +s.dataset.auto, { automatisch: s.checked });
      if (!zeile) s.checked = !s.checked;
      else { const k = kanal(zeile.id); if (k) Object.assign(k, zeile); }
    }));
    wurzel.querySelectorAll('[data-bestaetigen]').forEach((b) => (b.onclick = async () => {
      if (!confirm('Konto als bestätigt merken? Automatisch posten bleibt aus, bis du es einschaltest.')) return;
      await patch('posting_kanaele', +b.dataset.bestaetigen, { bestaetigt: true });
      await laden();
    }));
    wurzel.querySelectorAll('[data-freigeben]').forEach((b) => (b.onclick = async () => {
      await patch('posting_beitraege', +b.dataset.freigeben, L().freigabePatch());
      await laden();
    }));
    wurzel.querySelectorAll('[data-ablehnen]').forEach((b) => (b.onclick = async () => {
      await patch('posting_beitraege', +b.dataset.ablehnen, L().ablehnenPatch());
      await laden();
    }));
    wurzel.querySelectorAll('[data-entwurf]').forEach((b) => (b.onclick = async () => {
      await patch('posting_beitraege', +b.dataset.entwurf, { freigabe: 'offen' });
      await laden();
    }));
    wurzel.querySelectorAll('[data-nochmal]').forEach((b) => (b.onclick = async () => {
      await patch('posting_beitraege', +b.dataset.nochmal, L().nochmalPatch());
      await laden();
    }));
    wurzel.querySelectorAll('[data-aufgabe]').forEach((b) => (b.onclick = async () => {
      await patch('posting_beitraege', +b.dataset.aufgabe, L().zurAufgabePatch());
      await laden();
    }));
    wurzel.querySelectorAll('[data-online]').forEach((b) => (b.onclick = async () => {
      if (!confirm('Als veröffentlicht markieren? Es wird nichts an eine Plattform gesendet.')) return;
      const id = +b.dataset.online;
      const zeile = await patch('posting_beitraege', id, L().veroeffentlichtPatch('Von Hand als veröffentlicht markiert.'));
      if (zeile) {
        const db = client();
        if (db) await db.from('posting_aufgaben').update({ status: 'erledigt' }).eq('beitrag_id', id).eq('status', 'offen');
      }
      await laden();
    }));
    wurzel.querySelectorAll('[data-snap1]').forEach((b) => (b.onclick = async () => {
      const slot = beitrag(+b.dataset.snap1);
      if (!slot) return;
      try { await navigator.clipboard.writeText(L().snapCaptionText(slot) || L().kopiertext(slot, [])); }
      catch { melde('Caption konnte nicht kopiert werden'); }
      const liste = L().snapDownloads(slot.medien);
      for (const medium of liste) {
        const url = await snapMediumUrl(medium);
        if (url) await snapDateiLaden(url, medium.name);
      }
      await patch('posting_beitraege', slot.id, { exportiert_am: new Date().toISOString() });
      melde(liste.length ? 'Caption kopiert und Download gestartet' : 'Caption kopiert');
      await laden();
    }));
    wurzel.querySelectorAll('[data-snapdl]').forEach((a) => (a.onclick = async (event) => {
      event.preventDefault();
      const slot = beitrag(+a.dataset.snapdl);
      const medium = L().snapDownloads(slot && slot.medien)[+a.dataset.snapdli];
      const url = await snapMediumUrl(medium);
      if (!url) return melde('Download-Link nicht verfügbar.');
      await snapDateiLaden(url, medium.name);
    }));
    wurzel.querySelectorAll('[data-loeschen]').forEach((b) => (b.onclick = async () => {
      if (!confirm('Entwurf löschen?')) return;
      const db = client();
      const { error } = await db.from('posting_beitraege').delete().eq('id', +b.dataset.loeschen);
      if (error) return melde(error.message);
      await laden();
    }));
    wurzel.querySelectorAll('[data-kopieren]').forEach((b) => (b.onclick = () => {
      const aufgabe = aufgaben.find((a) => String(a.id) === b.dataset.kopieren);
      const links = (aufgabe && aufgabe.medien || []).map((m) => m.url).filter(Boolean);
      kopiere(L().kopiertext(aufgabe || {}, links));
    }));
    wurzel.querySelectorAll('[data-erledigt]').forEach((b) => (b.onclick = async () => {
      await patch('posting_aufgaben', +b.dataset.erledigt, { status: 'erledigt' });
      await laden();
    }));
    wurzel.querySelectorAll('[data-pfad]').forEach((b) => (b.onclick = () => mediumLink(b.dataset.pfad)));
  }

  async function vorladen() {
    const db = client();
    if (!db) return;
    try {
      const [e, a] = await Promise.all([
        db.from('posting_beitraege').select('id', { count: 'exact', head: true }).eq('status', 'entwurf'),
        db.from('posting_aufgaben').select('id', { count: 'exact', head: true }).eq('status', 'offen'),
      ]);
      if ((e.error || a.error) && /does not exist|schema cache|could not find/i.test(((e.error || a.error).message) || '')) {
        fehlt = true; zahl = 0; return;
      }
      if (e.error || a.error) return;
      zahl = (e.count || 0) + (a.count || 0);
      badge();
    } catch { /* Zähler ist nur ein Hinweis */ }
  }

  window.Posting = {
    html, offene: () => zahl,
    zeigen(el) {
      wurzel = el;
      if (!el) return;
      if (!geladen && !laedt) laden();
      else zeichnen();
    },
    neuLaden() { return laden(); },
    vorladen,
  };
})();
