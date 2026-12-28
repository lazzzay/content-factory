/* Rohmaterial-Eingang: Login wie im CMS, Client-Upload direkt in den privaten Blob-Store. */
(function () {
  'use strict';

  const L = window.RohmaterialLogik;
  const $ = (s) => document.querySelector(s);
  const z = { ich: '', queue: [], liste: [], stand: null, marke: '', wahl: '', uploadOffen: false, vorschau: new Map() };

  function toast(text) {
    const t = $('#toast');
    t.textContent = text;
    t.classList.add('on');
    setTimeout(() => t.classList.remove('on'), 3500);
  }

  function escapeHtml(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
    }[c]));
  }

  async function token() {
    const { data } = await sb.auth.getSession();
    return data && data.session ? data.session.access_token : '';
  }

  async function api(pfad, opt) {
    const t = await token();
    const headers = Object.assign({ Authorization: 'Bearer ' + t }, (opt && opt.headers) || {});
    if (opt && opt.body && !headers['Content-Type']) headers['Content-Type'] = 'application/json';
    const res = await fetch(pfad, Object.assign({}, opt, { headers }));
    const text = await res.text();
    let daten = null;
    try { daten = text ? JSON.parse(text) : null; } catch (e) { daten = { fehler: text }; }
    return { res, daten };
  }

  function banner(text, warn) {
    const el = $('#banner');
    if (!text) { el.hidden = true; el.textContent = ''; return; }
    el.hidden = false;
    el.textContent = text;
    el.classList.toggle('warn', !!warn);
  }

  function zeit(iso) {
    if (!iso) return '';
    try {
      return new Date(iso).toLocaleString('de-DE', { timeZone: 'Europe/Berlin' });
    } catch (e) { return iso; }
  }

  function zeichneQueue() {
    const el = $('#queue');
    const block = $('#queueBlock');
    if (block) block.hidden = !z.queue.length;
    if (!z.queue.length) {
      el.innerHTML = '';
      return;
    }
    el.innerHTML = z.queue.map((q) => {
      const f = q.fortschritt || { prozent: 0, geladen_mb: '0.0', gesamt_mb: L.mb(q.groesse), tempo: '' };
      return '<article class="karte ' + escapeHtml(q.lage) + '" data-id="' + escapeHtml(q.id) + '">'
        + '<b>' + escapeHtml(q.name) + '</b>'
        + '<div class="meta">' + escapeHtml(f.geladen_mb) + ' / ' + escapeHtml(f.gesamt_mb) + ' MB · '
        + escapeHtml(String(f.prozent)) + ' %'
        + (f.tempo ? ' · ' + escapeHtml(f.tempo) : '')
        + ' · ' + escapeHtml(q.statusText) + '</div>'
        + '<div class="balken" aria-hidden="true"><i style="width:' + Number(f.prozent) + '%"></i></div>'
        + '<div class="aktionen">'
        + (q.lage === 'laeuft' ? '<button class="tbtn mini" data-pause="' + escapeHtml(q.id) + '">Pause</button>' : '')
        + (q.lage === 'pause' || q.lage === 'fehler' ? '<button class="tbtn mini" data-retry="' + escapeHtml(q.id) + '">Nochmal</button>' : '')
        + '</div></article>';
    }).join('');
  }

  function liesEntwuerfe() {
    const entwurf = new Map();
    document.querySelectorAll('[data-eintrag]').forEach((karte) => {
      const id = karte.getAttribute('data-eintrag');
      const notiz = karte.querySelector('[data-notiz]');
      const marke = karte.querySelector('[data-marke]');
      const stand = karte.querySelector('[data-stand]');
      if (!id || !notiz) return;
      const eintrag = z.liste.find((x) => String(x.id) === id);
      const notizWert = notiz.value;
      const markeWert = marke ? marke.value : '';
      const geaendert = !eintrag
        || notizWert !== String(eintrag.notiz == null ? '' : eintrag.notiz)
        || markeWert !== String(eintrag.marke || '');
      if (geaendert || (stand && stand.textContent)) {
        entwurf.set(id, {
          notiz: notizWert,
          marke: markeWert,
          stand: stand ? stand.textContent : '',
          klasse: stand ? stand.className : 'speicherstand',
        });
      }
    });
    return entwurf;
  }

  function zeichneMarken() {
    const el = $('#rohMarken');
    if (!el) return;
    const marken = [['', 'Alle'], ['brand-a', 'Brand A'], ['brand-b', 'Brand B'], ['brand-c', 'Brand C']];
    el.innerHTML = marken.map(([id, label]) => '<button type="button" class="chip ' + (z.marke === id ? 'on' : '') + '" data-marke="' + escapeHtml(id) + '">' + escapeHtml(label) + '</button>').join('');
  }

  function zeichneSchublade(sichtbar) {
    const hinter = $('#rohSchubladeHinter');
    const box = $('#rohSchublade');
    if (!hinter || !box) return;
    const eintrag = (sichtbar || z.liste).find((e) => String(e.id) === String(z.wahl));
    const offen = !!eintrag;
    hinter.hidden = !offen;
    box.hidden = !offen;
    if (!offen) { box.innerHTML = ''; return; }
    box.innerHTML = '<header><h2>' + escapeHtml(eintrag.original_filename) + '</h2><button type="button" class="tbtn mini still" data-zu>Schließen</button></header><div class="inhalt">' + L.kartenHtml([eintrag], zeit) + '</div>';
    vorschauLaden(eintrag);
  }

  async function vorschauLaden(eintrag) {
    if (!eintrag || eintrag.id == null) return;
    const id = String(eintrag.id);
    const video = document.querySelector('#rohSchublade video[data-vorschau="' + CSS.escape(id) + '"]');
    const tab = document.querySelector('#rohSchublade [data-vorschau-tab="' + CSS.escape(id) + '"]');
    const stand = document.querySelector('#rohSchublade [data-vorschau-stand="' + CSS.escape(id) + '"]');
    if (!video) return;
    try {
      let url = z.vorschau.get(id);
      if (!url) {
        const { res, daten } = await api('/api/rohmaterial/' + encodeURIComponent(id) + '/vorschau');
        if (!res.ok || !daten || !daten.url) throw new Error((daten && daten.fehler) || 'Vorschau nicht verfügbar');
        url = daten.url;
        z.vorschau.set(id, url);
      }
      if (String(z.wahl) !== id) return;
      video.src = url;
      if (tab) tab.href = url;
      if (stand) stand.hidden = true;
    } catch (e) {
      if (stand) {
        stand.hidden = false;
        stand.textContent = (e && e.message) || 'Vorschau nicht verfügbar';
      }
    }
  }

  function zeichneListe() {
    const el = $('#liste');
    const fokus = document.activeElement;
    const karteFokus = fokus && fokus.closest ? fokus.closest('[data-eintrag]') : null;
    const fokusId = karteFokus ? karteFokus.getAttribute('data-eintrag') : '';
    const fokusFeld = fokus && fokus.getAttribute
      ? (fokus.hasAttribute('data-notiz') ? 'notiz' : (fokus.hasAttribute('data-marke') ? 'marke' : ''))
      : '';
    const auswahl = fokusFeld === 'notiz' && typeof fokus.selectionStart === 'number'
      ? [fokus.selectionStart, fokus.selectionEnd]
      : null;
    const entwuerfe = liesEntwuerfe();
    const sichtbar = z.liste.map((e) => {
      const d = entwuerfe.get(String(e.id));
      if (!d) return e;
      return Object.assign({}, e, { notiz: d.notiz, marke: d.marke });
    });
    const gefiltert = z.marke ? sichtbar.filter((e) => String(e.marke || '') === z.marke) : sichtbar;
    el.innerHTML = L.zeilenHtml(gefiltert, zeit);
    zeichneSchublade(sichtbar);
    zeichneMarken();
    entwuerfe.forEach((d, id) => {
      const stand = document.querySelector('[data-stand="' + CSS.escape(id) + '"]');
      if (!stand || !d.stand) return;
      stand.textContent = d.stand;
      stand.className = d.klasse || 'speicherstand';
    });
    if (fokusId && fokusFeld) {
      const neu = document.querySelector('[data-' + fokusFeld + '="' + CSS.escape(fokusId) + '"]');
      if (neu) {
        neu.focus();
        if (auswahl && neu.setSelectionRange) {
          try { neu.setSelectionRange(auswahl[0], auswahl[1]); } catch (err) { /* Auswahl bleibt am Ende */ }
        }
      }
    }
  }

  function setzeStand(id, text, klasse) {
    const stand = document.querySelector('[data-stand="' + CSS.escape(String(id)) + '"]');
    if (!stand) return;
    stand.textContent = text;
    stand.className = 'speicherstand' + (klasse ? ' ' + klasse : '');
  }

  async function speichereKarte(id) {
    const karte = document.querySelector('[data-eintrag="' + CSS.escape(String(id)) + '"]');
    if (!karte) return;
    const notizEl = karte.querySelector('[data-notiz]');
    const markeEl = karte.querySelector('[data-marke]');
    const knopf = karte.querySelector('[data-save]');
    const eintrag = z.liste.find((x) => String(x.id) === String(id));
    const body = L.speicherBody(eintrag, {
      notiz: notizEl ? notizEl.value : '',
      marke: markeEl ? markeEl.value : '',
    });
    if (knopf) knopf.disabled = true;
    setzeStand(id, 'speichert…', '');
    try {
      const { res, daten } = await api('/api/rohmaterial/' + encodeURIComponent(id), {
        method: 'PATCH',
        body: JSON.stringify(body),
      });
      if (!res.ok) {
        setzeStand(id, (daten && daten.fehler) || 'Speichern fehlgeschlagen', 'fehler');
        return;
      }
      const neu = daten && daten.eintrag ? daten.eintrag : null;
      if (eintrag) {
        eintrag.notiz = neu && neu.notiz != null ? neu.notiz : body.notiz;
        if (Object.prototype.hasOwnProperty.call(body, 'marke')) {
          eintrag.marke = neu ? neu.marke : (body.marke || null);
        } else if (neu && Object.prototype.hasOwnProperty.call(neu, 'marke')) {
          eintrag.marke = neu.marke;
        }
      }
      if (notizEl && eintrag) notizEl.value = eintrag.notiz == null ? '' : String(eintrag.notiz);
      if (markeEl && eintrag) markeEl.value = eintrag.marke || '';
      setzeStand(id, 'gespeichert', 'ok');
    } catch (e) {
      setzeStand(id, 'Speichern fehlgeschlagen', 'fehler');
    } finally {
      if (knopf) knopf.disabled = false;
    }
  }

  async function ladeStand() {
    const { res, daten } = await api('/api/rohmaterial?stand=1');
    if (!res.ok) {
      banner((daten && daten.fehler) || 'Stand konnte nicht geladen werden', true);
      return;
    }
    z.stand = daten;
    const teile = [];
    if (!daten.blob_bereit) teile.push('Blob-Speicher fehlt: ' + (daten.fehlend || []).join(', '));
    if (!daten.tabelle) teile.push(daten.hinweis || 'Migration 0029 fehlt noch');
    banner(teile.join(' · '), teile.length > 0);
  }

  async function ladeListe() {
    const { data, error } = await sb.from('rohmaterial_eingang')
      .select('id,original_filename,content_type,size_bytes,marke,notiz,status,created_at,updated_at,processed_at')
      .order('created_at', { ascending: false })
      .limit(80);
    if (error) {
      const { res, daten } = await api('/api/rohmaterial?limit=80');
      if (!res.ok) {
        $('#liste').innerHTML = '<p class="leer">' + escapeHtml((daten && daten.fehler) || error.message) + '</p>';
        return;
      }
      z.liste = daten.eintraege || [];
    } else {
      z.liste = data || [];
    }
    zeichneListe();
  }

  async function eintragen(blob, datei, notiz) {
    const { res, daten } = await api('/api/rohmaterial', {
      method: 'POST',
      body: JSON.stringify({
        original_filename: datei.name,
        blob_url: blob.url,
        blob_pathname: blob.pathname,
        content_type: blob.contentType || L.typVon(datei),
        size_bytes: datei.size,
        notiz,
      }),
    });
    if (!res.ok) throw new Error((daten && daten.fehler) || 'Eintrag fehlgeschlagen');
    return daten.eintrag;
  }

  async function starte(item) {
    const upload = window.VercelBlob && window.VercelBlob.upload;
    if (!upload) {
      item.lage = 'fehler';
      item.statusText = 'Upload-Bibliothek fehlt';
      zeichneQueue();
      return;
    }
    item.lage = 'laeuft';
    item.statusText = 'lädt';
    item.begonnen = Date.now();
    item.ctrl = new AbortController();
    zeichneQueue();
    try {
      const t = await token();
      const blob = await upload(L.pfadFuer(item.datei.name), item.datei, {
        access: 'private',
        handleUploadUrl: '/api/rohmaterial/upload',
        multipart: true,
        contentType: L.typVon(item.datei),
        abortSignal: item.ctrl.signal,
        headers: { Authorization: 'Bearer ' + t },
        clientPayload: JSON.stringify({
          original_filename: item.datei.name,
          content_type: L.typVon(item.datei),
          size_bytes: item.datei.size,
          notiz: item.notiz,
        }),
        onUploadProgress: ({ loaded, total, percentage }) => {
          item.fortschritt = L.fortschrittStand(loaded, total || item.datei.size, item.begonnen);
          item.fortschritt.prozent = percentage != null ? Math.round(percentage * 10) / 10 : item.fortschritt.prozent;
          zeichneQueue();
        },
      });
      item.statusText = 'trägt ein';
      zeichneQueue();
      await eintragen(blob, item.datei, item.notiz);
      item.lage = 'fertig';
      item.statusText = 'hochgeladen';
      item.fortschritt = L.fortschrittStand(item.datei.size, item.datei.size, item.begonnen);
      zeichneQueue();
      toast(item.datei.name + ' ist angekommen');
      await ladeListe();
    } catch (e) {
      if (item.ctrl && item.ctrl.signal.aborted) {
        item.lage = 'pause';
        item.statusText = 'pausiert';
      } else {
        item.lage = 'fehler';
        item.statusText = (e && e.message) ? String(e.message).slice(0, 80) : 'Netzfehler, nochmal versuchen';
      }
      zeichneQueue();
    }
  }

  function nimmDateien(files) {
    const notiz = L.notizSauber($('#notiz').value);
    Array.from(files || []).forEach((datei) => {
      const p = L.pruefeDatei(datei);
      if (!p.ok) { toast(datei.name + ': ' + p.fehler); return; }
      const item = {
        id: 'q' + Date.now() + Math.random().toString(16).slice(2),
        datei,
        name: p.dateiname,
        groesse: p.groesse,
        notiz,
        lage: 'wartet',
        statusText: 'wartet',
      };
      z.queue.unshift(item);
      starte(item);
    });
    zeichneQueue();
  }

  async function download(id) {
    const t = await token();
    const res = await fetch('/api/rohmaterial/' + id + '/download', { headers: { Authorization: 'Bearer ' + t } });
    if (!res.ok) { toast('Download fehlgeschlagen'); return; }
    const blob = await res.blob();
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = (z.liste.find((x) => String(x.id) === String(id)) || {}).original_filename || 'video';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }

  function zeige(an) {
    $('#login').hidden = an;
    $('#app').hidden = !an;
  }

  async function start(session) {
    z.ich = session.user.id;
    const { data: darf } = await sb.rpc('ist_mitglied');
    if (!darf) {
      zeige(true);
      banner('Für dieses Konto ist der Rohmaterial-Eingang nicht freigegeben.', true);
      $('#drop').hidden = true;
      return;
    }
    const { data } = await sb.from('mitglieder').select('name').eq('user_id', z.ich).maybeSingle();
    $('#ich').textContent = (data && data.name) || session.user.email || '';
    zeige(true);
    await ladeStand();
    await ladeListe();
  }

  async function abmelden() {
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
    $('#logout').onclick = abmelden;
    $('#theme').onclick = () => {
      const dunkel = document.documentElement.getAttribute('data-theme') === 'dark';
      document.documentElement.setAttribute('data-theme', dunkel ? 'light' : 'dark');
      try { localStorage.setItem('cf_theme', dunkel ? 'light' : 'dark'); } catch (err) { /* ohne Speicher weiter */ }
    };
    $('#dateien').addEventListener('change', (e) => {
      nimmDateien(e.target.files);
      e.target.value = '';
      z.uploadOffen = false;
      $('#drop').hidden = true;
    });
    const drop = $('#drop');
    ['dragenter', 'dragover'].forEach((ev) => drop.addEventListener(ev, (e) => {
      e.preventDefault(); drop.classList.add('zieht');
    }));
    ['dragleave', 'drop'].forEach((ev) => drop.addEventListener(ev, (e) => {
      e.preventDefault(); drop.classList.remove('zieht');
    }));
    drop.addEventListener('drop', (e) => nimmDateien(e.dataTransfer && e.dataTransfer.files));
    $('#queue').addEventListener('click', (e) => {
      const pause = e.target.closest('[data-pause]');
      const retry = e.target.closest('[data-retry]');
      if (pause) {
        const item = z.queue.find((q) => q.id === pause.getAttribute('data-pause'));
        if (item && item.ctrl) item.ctrl.abort();
      }
      if (retry) {
        const item = z.queue.find((q) => q.id === retry.getAttribute('data-retry'));
        if (item) starte(item);
      }
    });
    $('#liste').addEventListener('click', (e) => {
      const oeffnen = e.target.closest('[data-oeffnen]');
      if (oeffnen) { z.wahl = oeffnen.getAttribute('data-oeffnen'); zeichneListe(); }
    });
    const schubladeAktion = (e) => {
      if (e.target.closest('[data-zu]')) { z.wahl = ''; zeichneListe(); return; }
      const tab = e.target.closest('[data-vorschau-tab]');
      if (tab && (!tab.getAttribute('href') || tab.getAttribute('href') === '#')) {
        e.preventDefault();
        toast('Vorschau ist noch nicht bereit');
        return;
      }
      const btn = e.target.closest('[data-dl]');
      if (btn) download(btn.getAttribute('data-dl'));
      const save = e.target.closest('[data-save]');
      if (save) speichereKarte(save.getAttribute('data-save'));
    };
    $('#rohSchublade').addEventListener('click', schubladeAktion);
    $('#rohSchubladeHinter').addEventListener('click', () => { z.wahl = ''; zeichneListe(); });
    $('#rohMarken').addEventListener('click', (e) => {
      const marke = e.target.closest('[data-marke]');
      if (!marke) return;
      z.marke = marke.getAttribute('data-marke') || '';
      zeichneListe();
    });
    $('#hochladen').onclick = () => {
      z.uploadOffen = !z.uploadOffen;
      $('#drop').hidden = !z.uploadOffen;
    };
    function standLeeren(e) {
      const karte = e.target.closest('[data-eintrag]');
      if (!karte) return;
      const stand = karte.querySelector('[data-stand]');
      if (stand && stand.textContent) {
        stand.textContent = '';
        stand.className = 'speicherstand';
      }
    }
    $('#rohSchublade').addEventListener('input', standLeeren);
    $('#rohSchublade').addEventListener('change', standLeeren);
    $('#neuladen').onclick = () => { ladeStand(); ladeListe(); };
    const notizFeld = $('#notiz');
    if (notizFeld) notizFeld.maxLength = L.MAX_NOTIZ;
  }

  bind();
  zeichneQueue();
  sb.auth.getSession().then(({ data }) => {
    if (data && data.session) start(data.session);
    else zeige(false);
  });
  sb.auth.onAuthStateChange((_ev, session) => {
    if (session) start(session);
    else zeige(false);
  });
})();
