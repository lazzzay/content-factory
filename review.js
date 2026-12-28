/* Morgen-Freigabe auf /review. Login wie im CMS. Freigabe schreibt nur
   freigabe=freigegeben und pipeline=freigabe, Überarbeiten setzt pipeline=entwurf und aenderung_notiz.
   cms.js läuft hier nicht, damit die Adresse /review bleibt. */
(function () {
  'use strict';

  const R = window.ReviewLogik;
  const C = () => window.CmsLogik;
  const A = () => window.CloudAutomatikLogik;
  const L = () => window.PostingLogik;
  const SPALTEN = 'id,kanal_id,marke,plattform_code,geplant_fuer,status,freigabe,titel,text,medien,zusatz,ergebnis,extern_id';
  const SPALTEN_CMS = SPALTEN + ',pipeline,format,sprache,qc_notiz,aenderung_notiz,gruppe,repost_von,repost_nach_tagen';
  const SPALTEN_MASSE = SPALTEN_CMS + ',konto_art,exportiert_am';
  const SPALTEN_MASSE_OHNE_CMS = SPALTEN + ',konto_art,exportiert_am';
  const KANAL_SPALTEN = 'id,schluessel,marke,plattform,plattform_code,handle,url,quelle,veroeffentlichung,hinweis,aktiv,anschluss,automatisch,bestaetigt';
  const KANAL_SPALTEN_MASSE = KANAL_SPALTEN + ',konto_art';

  const $ = (s) => document.querySelector(s);
  const h = (s) => C().escapeHtml(s);
  const z = {
    ich: '', kanaele: [], beitraege: [], marke: '', queue: [], slide: 0,
    captionOffen: false, sheet: false, tags: [], undo: R.undoLeer(),
    pendingKarte: null, ziehen: null, laedt: false, bereit: false, letzteId: null,
    undoTimer: 0, undoTick: 0, hatPipeline: true, skripte: false,
    licht: { offen: false, urls: [], index: 0 },
  };
  const signiert = new Map();

  function toast(text) {
    if (typeof window.cmsToast === 'function') return window.cmsToast(text);
    const t = $('#toast');
    if (!t) return;
    t.textContent = text;
    t.classList.add('on');
    setTimeout(() => t.classList.remove('on'), 4500);
  }

  function banner(text, warn) {
    const el = $('#banner');
    if (!el) return;
    if (!text) { el.hidden = true; el.textContent = ''; return; }
    el.hidden = false;
    el.textContent = text;
    el.classList.toggle('warn', !!warn);
  }

  function kanal(id) {
    return z.kanaele.find((k) => String(k.id) === String(id));
  }

  function mediumUrl(m) {
    if (!m) return '';
    if (m.url && /^https:\/\//.test(String(m.url))) return m.url;
    if (m.pfad && (signiert.get(m.pfad) || {}).url) return signiert.get(m.pfad).url;
    return '';
  }

  function slotOpt() {
    return { marke: z.marke, istSlotBrief: A().istSlotBrief, hatPipeline: z.hatPipeline, skripte: z.skripte };
  }

  function queueNeu(behalten) {
    const alt = behalten ? z.queue.map((b) => b.id) : null;
    let liste = R.queueFiltern(z.beitraege, slotOpt());
    if (z.undo.pending) liste = R.ohneId(liste, z.undo.pending.id);
    if (alt && alt.length) {
      const nachId = new Map(liste.map((b) => [String(b.id), b]));
      const gehalten = alt.map((id) => nachId.get(String(id))).filter(Boolean);
      const rest = liste.filter((b) => !alt.some((id) => String(id) === String(b.id)));
      liste = gehalten.concat(rest);
    }
    z.queue = liste;
  }

  function aktuell() {
    return z.queue[0] || null;
  }

  function pauseVideos(wurzel) {
    (wurzel || document).querySelectorAll('video').forEach((v) => {
      try { v.pause(); } catch (e) { /* ohne Medium weiter */ }
    });
  }

  async function signiere(medien) {
    const db = typeof sb !== 'undefined' ? sb : null;
    const pfade = (medien || [])
      .filter((m) => m && m.pfad && !(m.url && /^https:\/\//.test(String(m.url))))
      .map((m) => m.pfad)
      .filter((p) => !((signiert.get(p) || {}).bis > Date.now() + 120000));
    if (!db || !pfade.length) return;
    const { data } = await db.storage.from('posting-medien').createSignedUrls(pfade, 3600);
    for (const d of data || []) if (d.signedUrl) signiert.set(d.path, { url: d.signedUrl, bis: Date.now() + 3500000 });
  }

  function markeBadge(marke) {
    if (marke === 'brand-a') return 'Brand A';
    return C().markeLabel(marke) || marke || '';
  }

  function karteHtml(b, rolle) {
    const k = kanal(b.kanal_id);
    const plattform = k ? k.plattform : (C().PLATTFORM[b.plattform_code] || b.plattform_code || '');
    const format = C().formatAus(b.plattform_code, b.medien, b.format);
    const konto = k ? k.handle : '';
    const termin = b.geplant_fuer ? L().formatBerlin(b.geplant_fuer) : 'ohne Termin';
    const mock = R.mockupHtml(b, k, { urlVon: mediumUrl, slide: rolle === 'vorne' ? z.slide : 0 });
    const formatAnders = format && String(format).toLowerCase() !== String(plattform || '').toLowerCase();
    const meta = [plattform, formatAnders ? format : ''].filter(Boolean).join(' · ');
    const trial = C().trialReelLabel(b);
    return '<article class="review-karte ' + rolle + '" data-id="' + h(String(b.id)) + '">'
      + (rolle === 'vorne' ? '<div class="review-stempel ja">Freigeben</div><div class="review-stempel nein">Überarbeiten</div>' : '')
      + '<div class="review-kopf">'
      + '<div class="review-kopf-links">'
      + '<span class="review-marke">' + h(markeBadge(b.marke)) + '</span>'
      + (meta ? '<span class="review-meta">' + h(meta) + '</span>' : '')
      + '</div>'
      + '<time class="review-termin">' + h(termin) + '</time>'
      + '</div>'
      + (trial ? '<div class="review-trial-zeile"><span class="review-trial">' + h(trial) + '</span></div>' : '')
      + '<div class="review-inhalt">'
      + (b.aenderung_notiz ? '<p class="review-notiz">Vorherige Notiz: ' + h(b.aenderung_notiz) + '</p>' : '')
      + mock
      + '</div></article>';
  }

  function zeichneMarken() {
    const el = $('#reviewMarken');
    if (!el) return;
    el.innerHTML = R.MARKEN_FILTER.map((m) =>
      '<button type="button" class="chip ' + (z.marke === m.id ? 'on' : '') + '" data-marke="' + h(m.id) + '">' + h(m.label) + '</button>'
    ).join('');
  }

  function zeichneZaehler() {
    const el = $('#zaehler');
    const pendingId = z.undo.pending && z.undo.pending.id;
    const basis = { marke: z.marke, istSlotBrief: A().istSlotBrief, hatPipeline: z.hatPipeline };
    const bereit = R.zaehlerOffen(z.beitraege, Object.assign({ skripte: false }, basis), pendingId);
    const skripte = R.zaehlerOffen(z.beitraege, Object.assign({ skripte: true }, basis), pendingId);
    if (el) {
      const lang = el.querySelector('.review-zaehler-lang');
      const kurz = el.querySelector('.review-zaehler-kurz');
      const langText = z.skripte ? R.skriptZaehlerText(skripte, false) : R.zaehlerText(bereit);
      const kurzText = z.skripte ? R.skriptZaehlerText(skripte, true) : R.zaehlerTextKurz(bereit);
      if (lang) lang.textContent = langText;
      if (kurz) kurz.textContent = kurzText;
      if (!lang && !kurz) el.textContent = langText;
    }
    const pill = $('#reviewUeberarbeitung');
    if (pill && window.RevisionLogik) {
      const n = window.RevisionLogik.brandKpis(z.beitraege, { marke: z.marke, hatPipeline: z.hatPipeline });
      const zahl = (z.marke ? (n[z.marke] && n[z.marke].ueberarbeitung) : (n.Alle && n.Alle.ueberarbeitung)) || 0;
      pill.hidden = zahl <= 0;
      pill.textContent = zahl + ' in Überarbeitung →';
      pill.href = '/content?v=ueberarbeitung' + (z.marke ? '&marke=' + encodeURIComponent(z.marke) : '') + '#a=ueberarbeitung';
    }
    const toggle = $('#skriptToggle');
    if (toggle) {
      const lang = toggle.querySelector('.review-skript-lang');
      const kurz = toggle.querySelector('.review-skript-kurz');
      if (lang) lang.textContent = R.skriptFilterText(skripte, false);
      if (kurz) kurz.textContent = R.skriptFilterText(skripte, true);
      if (!lang && !kurz) toggle.textContent = R.skriptFilterText(skripte, false);
      toggle.classList.toggle('on', !!z.skripte);
    }
  }

  function zeichneSheet() {
    const hinter = $('#sheetHinter');
    const sheet = $('#sheet');
    if (!hinter || !sheet) return;
    hinter.hidden = !z.sheet;
    sheet.hidden = !z.sheet;
    const tags = $('#sheetTags');
    if (tags) {
      tags.innerHTML = R.QUICK_TAGS.map((t) =>
        '<button type="button" class="' + (z.tags.includes(t) ? 'on' : '') + '" data-tag="' + h(t) + '">' + h(t) + '</button>'
      ).join('');
    }
    if (z.sheet) {
      const feld = $('#sheetText');
      if (feld) setTimeout(() => feld.focus(), 30);
    }
  }

  function zeichneUndo() {
    const box = $('#undo');
    if (!box) return;
    if (!z.undo.pending) { box.hidden = true; return; }
    box.hidden = false;
    const text = $('#undoText');
    if (text) text.textContent = z.undo.pending.art === 'feedback' ? 'Zurück zur Überarbeitung' : 'Freigegeben';
    const balken = $('#undoBalken');
    if (balken) balken.style.transform = 'scaleX(' + R.undoAnteil(z.undo) + ')';
  }

  function zeichnen() {
    zeichneMarken();
    zeichneZaehler();
    zeichneSheet();
    zeichneUndo();
    zeichneLicht();
    const buehne = $('#buehne');
    const aktionen = $('#aktionen');
    if (!buehne) return;
    pauseVideos(buehne);
    const oben = aktuell();
    const next = z.queue[1];
    if (!oben || String(z.letzteId) !== String(oben.id)) {
      z.slide = 0;
      z.letzteId = oben ? oben.id : null;
    }
    if (!oben) {
      buehne.innerHTML = '<div class="review-leer"><div><b>Alles freigegeben!</b>Keine offenen Posts mehr.</div></div>';
      if (aktionen) aktionen.hidden = true;
      return;
    }
    if (aktionen) aktionen.hidden = !!z.sheet;
    buehne.innerHTML = (next ? karteHtml(next, 'hinten') : '') + karteHtml(oben, 'vorne');
    bindeKarte();
    const medien = (oben.medien || []).concat(next ? next.medien || [] : []);
    const fehlend = medien.some((m) => m && m.pfad && !mediumUrl(m));
    if (fehlend) {
      const vorher = medien.map((m) => mediumUrl(m)).join('|');
      signiere(medien).then(() => {
        const nachher = medien.map((m) => mediumUrl(m)).join('|');
        if (nachher === vorher) return;
        const video = buehne.querySelector('video');
        if (video && !video.paused) return;
        if (z.ziehen) return;
        const aktuelle = aktuell();
        if (!aktuelle || String(aktuelle.id) !== String(oben.id)) return;
        zeichnen();
      }).catch(() => {});
    }
  }

  function stempelSetzen(karte, dx) {
    if (!karte) return;
    const stand = R.stempelStand(dx);
    const ja = karte.querySelector('.review-stempel.ja');
    const nein = karte.querySelector('.review-stempel.nein');
    if (ja) ja.style.opacity = stand.art === 'freigeben' ? String(stand.staerke) : '0';
    if (nein) nein.style.opacity = stand.art === 'ueberarbeiten' ? String(stand.staerke) : '0';
  }

  function bewegungReduziert() {
    try { return window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch (e) { return false; }
  }

  function stapelSetzen(dx) {
    const hinten = document.querySelector('.review-karte.hinten');
    if (!hinten) return;
    hinten.classList.add('lebt');
    const stand = R.stapelStand(dx);
    hinten.style.transform = stand.transform;
    hinten.style.opacity = String(stand.opacity);
  }

  function stapelZurueck() {
    const hinten = document.querySelector('.review-karte.hinten');
    if (!hinten) return;
    hinten.classList.remove('lebt');
    hinten.style.transform = '';
    hinten.style.opacity = '';
  }

  function flugRaus(karte, dx, dy) {
    if (!karte) return Promise.resolve();
    if (bewegungReduziert()) {
      karte.style.opacity = '0';
      return Promise.resolve();
    }
    const breite = karte.getBoundingClientRect().width || 420;
    const richtung = (Number(dx) || 0) >= 0 ? 1 : -1;
    karte.classList.remove('zieht', 'zurueck');
    karte.classList.add(richtung > 0 ? 'raus-rechts' : 'raus-links');
    karte.style.transform = R.rausTransform(dx || richtung * 48, dy, breite);
    karte.style.opacity = '0';
    stapelSetzen(richtung * R.SCHWELLE);
    return new Promise((resolve) => {
      let fertig = false;
      const ende = () => { if (fertig) return; fertig = true; resolve(); };
      karte.addEventListener('transitionend', ende, { once: true });
      setTimeout(ende, 380);
    });
  }

  function karteZurueck(karte) {
    if (!karte) return;
    karte.classList.remove('zieht');
    if (!bewegungReduziert()) karte.classList.add('zurueck');
    karte.style.transform = '';
    stempelSetzen(karte, 0);
    stapelZurueck();
    setTimeout(() => karte.classList.remove('zurueck'), bewegungReduziert() ? 0 : 380);
  }

  function bindeKarte() {
    const karte = document.querySelector('.review-karte.vorne');
    if (!karte) return;
    karte.addEventListener('pointerdown', ziehenStart);
    const cap = karte.querySelector('[data-caption-text]');
    if (cap) cap.addEventListener('click', (e) => {
      e.preventDefault();
      cap.classList.toggle('offen');
    });
    bindeReel(karte);
    bindeZoom(karte);
    const karussell = karte.querySelector('.review-karussell');
    if (karussell) bindeKarussell(karussell);
  }

  function lichtUrls(karte) {
    const wurzel = karte || document.querySelector('.review-karte.vorne');
    if (!wurzel) return [];
    return Array.from(wurzel.querySelectorAll('[data-zoom-bild]'))
      .map((img) => img.getAttribute('src') || '')
      .filter(Boolean);
  }

  function oeffneLicht(index) {
    const urls = lichtUrls();
    if (!urls.length) return;
    const b = aktuell();
    const bilder = b ? R.bilderVon(b, mediumUrl).map((x) => x.url).filter(Boolean) : urls;
    const liste = bilder.length ? bilder : urls;
    z.licht = {
      offen: true,
      urls: liste,
      index: R.lichtIndex(index == null ? z.slide : index, 0, liste.length),
    };
    zeichneLicht();
  }

  function schliesseLicht() {
    if (!z.licht.offen) return;
    const index = z.licht.index;
    z.licht = { offen: false, urls: [], index: 0 };
    zeichneLicht();
    if (index !== z.slide) {
      z.slide = index;
      zeichnen();
    } else if (aktuell()) {
      const karte = document.querySelector('.review-karte.vorne');
      const stand = karte && karte.querySelector('.review-karussell');
      if (stand && Number(stand.getAttribute('data-slide-index')) !== index) {
        z.slide = index;
        zeichnen();
      }
    }
  }

  function lichtBlaettern(delta) {
    if (!z.licht.offen || !z.licht.urls.length) return;
    z.licht.index = R.lichtIndex(z.licht.index, delta, z.licht.urls.length);
    z.slide = z.licht.index;
    zeichneLicht();
  }

  function zeichneLicht() {
    const box = $('#licht');
    const bild = $('#lichtBild');
    const zahl = $('#lichtZahl');
    if (!box || !bild) return;
    box.hidden = !z.licht.offen;
    document.body.classList.toggle('review-licht-an', !!z.licht.offen);
    if (!z.licht.offen) {
      bild.removeAttribute('src');
      return;
    }
    const url = z.licht.urls[z.licht.index] || '';
    bild.src = url;
    bild.alt = 'Folie ' + (z.licht.index + 1);
    const mehrere = z.licht.urls.length > 1;
    box.querySelectorAll('[data-licht]').forEach((btn) => { btn.hidden = !mehrere; });
    if (zahl) {
      zahl.hidden = !mehrere;
      zahl.textContent = (z.licht.index + 1) + '/' + z.licht.urls.length;
    }
  }

  function bindeZoom(karte) {
    karte.addEventListener('click', (e) => {
      const knopf = e.target.closest('[data-zoom]');
      if (!knopf) return;
      e.preventDefault();
      e.stopPropagation();
      oeffneLicht(z.slide);
    });
    const feed = karte.querySelector('.review-feed-bild');
    if (feed) {
      feed.addEventListener('click', (e) => {
        e.preventDefault();
        oeffneLicht(0);
      });
    }
  }

  function bindeReel(karte) {
    const video = karte.querySelector('video');
    const play = karte.querySelector('[data-play]');
    const mute = karte.querySelector('[data-mute]');
    if (!video) return;
    video.muted = true;
    if (play) play.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (video.paused) video.play().catch(() => {});
      else video.pause();
      play.innerHTML = video.paused ? R.ikon('play') : R.ikon('pause');
    });
    if (mute) mute.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      video.muted = !video.muted;
      mute.innerHTML = video.muted ? R.ikon('mute') : R.ikon('laut');
    });
  }

  function bindeKarussell(box) {
    let stand = R.karussellLeer();
    const buehne = box.querySelector('.review-karussell-buehne') || box;
    function zuruecksetzen() {
      stand = R.karussellLeer();
    }
    buehne.addEventListener('pointerdown', (e) => {
      if (e.target.closest('button,a')) return;
      e.stopPropagation();
      stand = R.karussellStart({ pointerId: e.pointerId, x: e.clientX, y: e.clientY });
    });
    buehne.addEventListener('pointermove', (e) => {
      if (!R.karussellSollErfassen(stand, { pointerId: e.pointerId, x: e.clientX, y: e.clientY })) return;
      stand = Object.assign({}, stand, { erfasst: true });
      try { buehne.setPointerCapture(e.pointerId); } catch (err) { /* ohne Capture weiter */ }
    });
    buehne.addEventListener('pointerup', (e) => {
      if (e.target.closest('button,a')) { zuruecksetzen(); return; }
      if (!stand.aktiv || e.pointerId !== stand.aktivId) return;
      const ende = R.karussellEnde(stand, { pointerId: e.pointerId, x: e.clientX, y: e.clientY });
      stand = ende.stand;
      if (ende.aktion === 'licht') {
        if (e.target.closest('[data-zoom-bild], .review-karussell-buehne')) oeffneLicht(z.slide);
        return;
      }
      if (ende.aktion === 'blaettern') blaettern(ende.delta);
    });
    function abbruch(e) {
      if (stand.aktivId != null && e.pointerId !== stand.aktivId) return;
      zuruecksetzen();
    }
    buehne.addEventListener('pointercancel', abbruch);
    buehne.addEventListener('lostpointercapture', abbruch);
    box.addEventListener('click', (e) => {
      const zu = e.target.closest('[data-slide-zu]');
      const schritt = e.target.closest('[data-slide]');
      if (zu) { z.slide = +zu.getAttribute('data-slide-zu') || 0; zeichnen(); }
      if (schritt) blaettern(+schritt.getAttribute('data-slide') || 0);
    });
  }

  function blaettern(delta) {
    const b = aktuell();
    if (!b) return;
    const n = (b.medien || []).filter((m) => m && (m.art === 'bild' || /\.(jpe?g|png|webp|gif)$/i.test(String(m.url || m.pfad || m.name || '')))).length || 1;
    z.slide = (z.slide + delta + n) % n;
    zeichnen();
  }

  function ziehenStart(e) {
    if (z.sheet || z.licht.offen || z.ziehen) return;
    if (e.button != null && e.button !== 0) return;
    if (!R.darfKarteZiehen(e.target)) return;
    const karte = e.currentTarget;
    z.ziehen = {
      id: e.pointerId, x: e.clientX, y: e.clientY, dx: 0, dy: 0, achse: '', karte,
      proben: [{ x: e.clientX, t: performance.now() }],
    };
    karte.classList.add('zieht');
    karte.style.transition = 'none';
    try { karte.setPointerCapture(e.pointerId); } catch (err) { /* ohne Capture weiter */ }
    karte.addEventListener('pointermove', ziehenMove);
    karte.addEventListener('pointerup', ziehenEnde);
    karte.addEventListener('pointercancel', ziehenEnde);
  }

  function ziehenMove(e) {
    const zieh = z.ziehen;
    if (!zieh || e.pointerId !== zieh.id) return;
    zieh.dx = e.clientX - zieh.x;
    zieh.dy = e.clientY - zieh.y;
    zieh.proben.push({ x: e.clientX, t: performance.now() });
    if (zieh.proben.length > 16) zieh.proben.shift();
    zieh.achse = R.gestenAchse({ dx: zieh.dx, dy: zieh.dy, achse: zieh.achse });
    if (zieh.achse === 'y') return;
    if (zieh.achse === 'x') {
      e.preventDefault();
      zieh.karte.style.transition = 'none';
      zieh.karte.style.transform = R.kartenTransform(zieh.dx, zieh.dy * 0.15);
      stempelSetzen(zieh.karte, zieh.dx);
      stapelSetzen(zieh.dx);
    }
  }

  function ziehenEnde(e) {
    const zieh = z.ziehen;
    if (!zieh || (e && e.pointerId !== zieh.id)) return;
    const karte = zieh.karte;
    karte.classList.remove('zieht');
    karte.style.transition = '';
    karte.removeEventListener('pointermove', ziehenMove);
    karte.removeEventListener('pointerup', ziehenEnde);
    karte.removeEventListener('pointercancel', ziehenEnde);
    const abbruch = e && e.type === 'pointercancel';
    const vx = R.vxAusProben(zieh.proben, performance.now());
    const entscheidung = abbruch ? 'keine' : R.gestenEntscheidung({
      dx: zieh.dx, dy: zieh.dy, achse: zieh.achse, vx,
    });
    z.ziehen = null;
    if (entscheidung === 'freigeben') return freigeben({ dx: zieh.dx, dy: zieh.dy });
    if (entscheidung === 'ueberarbeiten') {
      karteZurueck(karte);
      return oeffneFeedback();
    }
    karteZurueck(karte);
  }

  function undoStoppen() {
    if (z.undoTimer) { clearTimeout(z.undoTimer); z.undoTimer = 0; }
    if (z.undoTick) { clearInterval(z.undoTick); z.undoTick = 0; }
  }

  function undoStarten() {
    undoStoppen();
    zeichneUndo();
    z.undoTick = setInterval(zeichneUndo, 80);
    z.undoTimer = setTimeout(() => { commitPending(); }, R.undoRest(z.undo) || R.UNDO_MS);
  }

  async function flushPending() {
    if (!z.undo.pending) return;
    await commitPending();
  }

  async function commitPending() {
    const pending = z.undo.pending;
    const karte = z.pendingKarte;
    if (!pending) return;
    undoStoppen();
    z.undo = R.undoLeer();
    zeichneUndo();
    const db = typeof sb !== 'undefined' ? sb : null;
    if (!db) {
      wiederherstellen(karte, 'Keine Verbindung zur Datenbank.');
      return;
    }
    try {
      let antwort;
      if (pending.art === 'freigabe') {
        antwort = await db.from('posting_beitraege')
          .update({ freigabe: 'freigegeben', pipeline: 'freigabe' })
          .eq('id', pending.id)
          .eq('status', 'entwurf')
          .select();
      } else {
        antwort = await db.from('posting_beitraege')
          .update({ pipeline: 'entwurf', aenderung_notiz: pending.notiz || '' })
          .eq('id', pending.id)
          .eq('status', 'entwurf')
          .select();
      }
      if (antwort.error || !antwort.data || !antwort.data.length) {
        const grund = (antwort.error && antwort.error.message) || 'Der Beitrag ist nicht mehr im Entwurf.';
        wiederherstellen(karte, grund);
        return;
      }
      const neu = antwort.data[0];
      z.beitraege = z.beitraege.map((b) => String(b.id) === String(neu.id) ? Object.assign({}, b, neu) : b);
      z.pendingKarte = null;
      zeichneZaehler();
    } catch (err) {
      wiederherstellen(karte, (err && err.message) || 'Speichern fehlgeschlagen.');
    }
  }

  function wiederherstellen(karte, grund) {
    if (karte) {
      z.queue = R.zurueckNachOben(z.queue, karte);
      z.beitraege = z.beitraege.map((b) => String(b.id) === String(karte.id) ? karte : b);
    }
    z.pendingKarte = null;
    toast(grund || 'Speichern fehlgeschlagen.');
    zeichnen();
  }

  function rueckgaengig() {
    if (!z.undo.pending) return;
    const karte = z.pendingKarte;
    undoStoppen();
    z.undo = R.undoLeer();
    z.pendingKarte = null;
    if (karte) z.queue = R.zurueckNachOben(z.queue, karte);
    zeichnen();
  }

  async function nachAktion(karte, art, extra) {
    await flushPending();
    pauseVideos();
    z.captionOffen = false;
    z.slide = 0;
    z.pendingKarte = karte;
    schliesseLicht();
    z.queue = R.ohneId(z.queue, karte.id);
    z.undo = R.undoPlanen(z.undo, {
      id: karte.id,
      art,
      vorher: {
        pipeline: karte.pipeline,
        aenderung_notiz: karte.aenderung_notiz,
      },
      notiz: extra && extra.notiz,
    });
    zeichnen();
    undoStarten();
  }

  async function freigeben(flug) {
    if (z.sheet || z.licht.offen) return;
    const karte = aktuell();
    if (!karte) return;
    const vorne = document.querySelector('.review-karte.vorne');
    await flugRaus(vorne, (flug && flug.dx) || 120, (flug && flug.dy) || 0);
    await nachAktion(karte, 'freigabe');
  }

  function oeffneFeedback() {
    if (!aktuell() || z.licht.offen) return;
    z.sheet = true;
    z.tags = [];
    const feld = $('#sheetText');
    if (feld) feld.value = '';
    zeichneSheet();
    const aktionen = $('#aktionen');
    if (aktionen) aktionen.hidden = true;
  }

  function schliesseFeedback() {
    z.sheet = false;
    zeichneSheet();
    zeichnen();
  }

  async function sendeFeedback(ohne) {
    const karte = aktuell();
    if (!karte) return;
    const feld = $('#sheetText');
    const notiz = R.feedbackNotiz({
      tags: z.tags,
      text: feld ? feld.value : '',
      ohneFeedback: !!ohne,
    });
    z.sheet = false;
    zeichneSheet();
    const vorne = document.querySelector('.review-karte.vorne');
    await flugRaus(vorne, -120, 0);
    await nachAktion(karte, 'feedback', { notiz });
  }

  async function spaeter() {
    if (z.sheet || z.licht.offen) return;
    await flushPending();
    const karte = aktuell();
    if (!karte || z.queue.length < 2) return;
    pauseVideos();
    z.captionOffen = false;
    z.slide = 0;
    z.queue = R.skipNachHinten(z.queue, karte.id);
    zeichnen();
  }

  async function laden(still) {
    const db = typeof sb !== 'undefined' ? sb : null;
    if (!db || z.laedt) return;
    z.laedt = true;
    if (!still) banner('');
    try {
      let kanaele = await db.from('posting_kanaele').select(KANAL_SPALTEN_MASSE).order('marke').order('plattform');
      if (kanaele.error && C().fehlendeMasseSpalte(kanaele.error)) {
        kanaele = await db.from('posting_kanaele').select(KANAL_SPALTEN).order('marke').order('plattform');
      }
      let beitraege = await db.from('posting_beitraege').select(SPALTEN_MASSE).order('geplant_fuer').limit(2000);
      if (beitraege.error && C().fehlendeMasseSpalte(beitraege.error)) {
        beitraege = await db.from('posting_beitraege').select(SPALTEN_CMS).order('geplant_fuer').limit(2000);
      }
      if (beitraege.error && C().fehlendeCmsSpalte(beitraege.error)) {
        z.hatPipeline = false;
        beitraege = await db.from('posting_beitraege').select(SPALTEN_MASSE_OHNE_CMS).order('geplant_fuer').limit(2000);
      } else if (!beitraege.error) {
        z.hatPipeline = true;
      }
      const meldung = ((kanaele.error || beitraege.error) || {}).message || '';
      if (/does not exist|could not find the table|schema cache/i.test(meldung)) {
        banner('Die Posting-Tabellen fehlen noch. Im SQL-Editor 0023_posting.sql ausführen.', true);
        z.kanaele = []; z.beitraege = [];
      } else if (kanaele.error || beitraege.error) {
        throw kanaele.error || beitraege.error;
      } else {
        z.kanaele = kanaele.data || [];
        z.beitraege = beitraege.data || [];
      }
      queueNeu(true);
      zeichnen();
    } catch (e) {
      banner('Laden fehlgeschlagen: ' + ((e && e.message) || e), true);
    } finally {
      z.laedt = false;
    }
  }

  function zeige(an) {
    $('#login').hidden = an;
    $('#app').hidden = !an;
  }

  async function start(session) {
    if (z.bereit && z.ich === session.user.id) {
      zeige(true);
      return;
    }
    z.ich = session.user.id;
    const { data: darf } = await sb.rpc('ist_mitglied');
    if (!darf) {
      zeige(true);
      banner('Für dieses Konto ist die Morgen-Freigabe nicht freigegeben.', true);
      $('#buehne').innerHTML = '';
      return;
    }
    const { data } = await sb.from('mitglieder').select('name').eq('user_id', z.ich).maybeSingle();
    $('#ich').textContent = (data && data.name) || session.user.email || '';
    zeige(true);
    z.bereit = true;
    document.dispatchEvent(new CustomEvent('cms-bereit'));
  }

  async function abmelden() {
    await flushPending();
    await sb.auth.signOut();
    location.reload();
  }

  function bind() {
    $('#loginform').addEventListener('submit', async (e) => {
      e.preventDefault();
      const knopf = e.target.querySelector('button');
      const fehler = $('#li_err');
      fehler.textContent = '';
      knopf.disabled = true;
      const { error } = await sb.auth.signInWithPassword({
        email: ($('#li_email').value || '').trim(),
        password: $('#li_pass').value || '',
      });
      knopf.disabled = false;
      if (error) fehler.textContent = 'Anmeldung fehlgeschlagen: ' + error.message;
      else $('#li_pass').value = '';
    });
    $('#theme').onclick = () => {
      const dunkel = document.documentElement.getAttribute('data-theme') === 'dark';
      document.documentElement.setAttribute('data-theme', dunkel ? 'light' : 'dark');
      try { localStorage.setItem('cf_theme', dunkel ? 'light' : 'dark'); } catch (err) { /* ohne Speicher weiter */ }
    };
    $('#logout').onclick = abmelden;
    $('#neuladen').onclick = () => flushPending().then(() => laden());
    $('#btnJa').onclick = () => freigeben();
    $('#btnNein').onclick = () => oeffneFeedback();
    $('#btnSkip').onclick = () => spaeter();
    $('#undoKnopf').onclick = () => rueckgaengig();
    $('#sheetZu').onclick = () => schliesseFeedback();
    $('#sheetHinter').onclick = () => schliesseFeedback();
    $('#sheetSenden').onclick = () => sendeFeedback(false);
    $('#sheetOhne').onclick = () => sendeFeedback(true);
    $('#lichtZu').onclick = () => schliesseLicht();
    $('#licht').addEventListener('click', (e) => {
      if (e.target.id === 'licht') schliesseLicht();
      const nav = e.target.closest('[data-licht]');
      if (nav) lichtBlaettern(+nav.getAttribute('data-licht') || 0);
    });
    $('#sheetTags').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-tag]');
      if (!btn) return;
      const tag = btn.getAttribute('data-tag');
      z.tags = z.tags.includes(tag) ? z.tags.filter((t) => t !== tag) : z.tags.concat([tag]);
      zeichneSheet();
    });
    $('#reviewMarken').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-marke]');
      if (!btn) return;
      z.marke = btn.getAttribute('data-marke') || '';
      z.slide = 0;
      z.captionOffen = false;
      queueNeu(false);
      zeichnen();
    });
    $('#skriptToggle').addEventListener('click', () => {
      z.skripte = !z.skripte;
      z.slide = 0;
      queueNeu(false);
      zeichnen();
    });
    document.addEventListener('keydown', (e) => {
      const aktion = R.tastaturAktion({
        key: e.key,
        ctrlKey: e.ctrlKey,
        metaKey: e.metaKey,
        altKey: e.altKey,
        shiftKey: e.shiftKey,
        targetTag: e.target && e.target.tagName,
        contentEditable: !!(e.target && e.target.isContentEditable),
      }, { sheetOffen: z.sheet, lichtOffen: z.licht.offen });
      if (aktion === 'sheet-zu') { e.preventDefault(); schliesseFeedback(); }
      if (aktion === 'licht-zu') { e.preventDefault(); schliesseLicht(); }
      if (aktion === 'licht-weiter') { e.preventDefault(); lichtBlaettern(1); }
      if (aktion === 'licht-zurueck') { e.preventDefault(); lichtBlaettern(-1); }
      if (aktion === 'freigeben') { e.preventDefault(); freigeben(); }
      if (aktion === 'feedback') { e.preventDefault(); oeffneFeedback(); }
    });
    document.addEventListener('cms-bereit', () => { laden(); });
    window.addEventListener('focus', () => {
      if (!z.bereit) return;
      flushPending().then(() => laden(true));
    });
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) flushPending();
      else if (z.bereit) flushPending().then(() => laden(true));
    });
    window.addEventListener('pagehide', () => { flushPending(); });
  }

  window.Review = {
    start, laden, stand: () => z,
    zeigenMitDaten(kanaele, beitraege) {
      z.kanaele = kanaele || [];
      z.beitraege = beitraege || [];
      z.bereit = true;
      z.slide = 0;
      z.letzteId = null;
      z.licht = { offen: false, urls: [], index: 0 };
      zeige(true);
      queueNeu(false);
      zeichnen();
    },
  };

  bind();
  zeichneMarken();
  sb.auth.getSession().then(({ data }) => {
    if (data && data.session) start(data.session);
    else zeige(false);
  });
  sb.auth.onAuthStateChange((_ev, session) => {
    if (session) start(session);
    else zeige(false);
  });
})();
