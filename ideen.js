/* Ideen-Hub auf /ideen. Login wie im CMS. Schreibt nur content_ideen. */
(function () {
  'use strict';

  const L = window.IdeenLogik;
  const $ = (s) => document.querySelector(s);
  const z = {
    ich: '',
    name: 'Team',
    liste: [],
    offen: '',
    filter: L.leseFilterAusSuche(location.search),
    laedt: false,
  };

  function toast(text) {
    const t = $('#toast');
    t.textContent = text;
    t.classList.add('on');
    setTimeout(() => t.classList.remove('on'), 3500);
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
      return new Date(iso).toLocaleString('de-DE', { timeZone: 'Europe/Berlin', dateStyle: 'short', timeStyle: 'short' });
    } catch (e) { return iso; }
  }

  function optionenHtml(liste, gewaehlt, leer) {
    const start = leer ? '<option value="">' + L.escapeHtml(leer) + '</option>' : '';
    return start + liste.map((o) => '<option value="' + L.escapeHtml(o.id) + '"' + (o.id === gewaehlt ? ' selected' : '') + '>' + L.escapeHtml(o.label) + '</option>').join('');
  }

  function urlSchreiben() {
    const q = L.schreibeFilterInSuche(z.filter);
    const ziel = location.pathname + q;
    if (location.pathname + location.search !== ziel) history.replaceState(null, '', ziel);
  }

  function zeichneFilter() {
    const marken = [{ id: '', label: 'Alle' }].concat(L.MARKE_OPTIONEN);
    $('#marken').innerHTML = marken.map((m) =>
      '<button type="button" class="chip' + (z.filter.marke === m.id ? ' on' : '') + '" data-marke="' + L.escapeHtml(m.id) + '">' + L.escapeHtml(m.label) + '</button>'
    ).join('');
    $('#zumFilmen').classList.toggle('on', z.filter.filter === 'zum_filmen');
    $('#formatFilter').innerHTML = optionenHtml(L.FORMAT_OPTIONEN, z.filter.format, 'Alle Formate');
    const statusChips = [{ id: 'offen', label: 'Alle offen' }].concat(L.STATUS_OPTIONEN);
    $('#statusFilter').innerHTML = statusChips.map((s) =>
      '<button type="button" class="chip' + ((z.filter.status || 'offen') === s.id ? ' on' : '') + '" data-status="' + L.escapeHtml(s.id) + '">' + L.escapeHtml(s.label) + '</button>'
    ).join('');
    if ($('#suche').value !== (z.filter.suche || '')) $('#suche').value = z.filter.suche || '';
    const k = L.kpis(z.liste);
    $('#kpis').textContent = k.offen + ' offen · ' + k.zumFilmen + ' zum Filmen · ' + k.hoch + ' hoch';
  }

  function karteHtml(idee) {
    const id = String(idee.id);
    const offen = z.offen === id;
    const hook = L.kuerze(idee.hook, 140);
    const quelle = L.quelleSicher(idee.quelle);
    const quelleHtml = quelle.ok && quelle.wert
      ? '<p class="ideen-quelle"><a href="' + L.escapeHtml(quelle.wert) + '" target="_blank" rel="noopener noreferrer">' + L.escapeHtml(quelle.wert) + '</a></p>'
      : (idee.quelle ? '<p class="ideen-quelle">' + L.escapeHtml(idee.quelle) + '</p>' : '');
    const kopf = '<button type="button" class="ideen-karte-kopf" data-auf="' + L.escapeHtml(id) + '" aria-expanded="' + (offen ? 'true' : 'false') + '">'
      + '<div class="ideen-badges">'
      + '<span class="ideen-pill ' + L.escapeHtml(idee.prioritaet || 'normal') + '">' + L.escapeHtml(L.prioritaetLabel(idee.prioritaet)) + '</span>'
      + '<span class="ideen-pill">' + L.escapeHtml(L.markeLabel(idee.marke)) + '</span>'
      + '<span class="ideen-pill">' + L.escapeHtml(L.formatLabel(idee.format)) + '</span>'
      + '<span class="ideen-pill">' + L.escapeHtml(L.statusLabel(idee.status)) + '</span>'
      + '</div>'
      + '<h2>' + L.escapeHtml(idee.titel || '') + '</h2>'
      + (hook ? '<p class="ideen-hook">' + L.escapeHtml(hook) + '</p>' : '')
      + '<p class="ideen-meta">' + L.escapeHtml(idee.erstellt_von || '') + ' · ' + L.escapeHtml(zeit(idee.created_at)) + '</p>'
      + '</button>';
    if (!offen) return '<article class="ideen-karte" data-id="' + L.escapeHtml(id) + '">' + kopf + '</article>';
    const statusKnoepfe = [
      ['will_filmen', 'Will ich filmen'],
      ['in_produktion', 'In Produktion'],
      ['umgesetzt', 'Umgesetzt'],
      ['verworfen', 'Verwerfen'],
    ].map(([sid, label]) =>
      '<button type="button" class="tbtn mini' + (idee.status === sid ? ' accent' : '') + '" data-status-setzen="' + sid + '" data-id="' + L.escapeHtml(id) + '">' + label + '</button>'
    ).join('');
    return '<article class="ideen-karte offen" data-id="' + L.escapeHtml(id) + '">' + kopf
      + '<div class="ideen-karte-body">'
      + (idee.hook ? '<div class="ideen-block"><h3>Hook</h3><div class="ideen-text">' + L.formatTextHtml(idee.hook) + '</div></div>' : '')
      + (idee.skript ? '<div class="ideen-block"><h3>Skript / Shotlist</h3><div class="ideen-text ideen-skript">' + L.formatTextHtml(idee.skript) + '</div></div>' : '<p class="ideen-meta">Kein Skript hinterlegt.</p>')
      + '<div class="ideen-aktionen"><button type="button" class="tbtn mini" data-kopieren="' + L.escapeHtml(id) + '">Skript kopieren</button></div>'
      + quelleHtml
      + '<label class="ideen-notiz">Notiz<textarea data-notiz="' + L.escapeHtml(id) + '" maxlength="' + L.MAX_NOTIZ + '" rows="3">' + L.escapeHtml(idee.notiz || '') + '</textarea>'
      + '<button type="button" class="tbtn mini" data-notiz-speichern="' + L.escapeHtml(id) + '">Notiz speichern</button></label>'
      + '<div class="ideen-aktionen">' + statusKnoepfe + '</div>'
      + '</div></article>';
  }

  function zeichneListe() {
    zeichneFilter();
    const sichtbar = L.sichtbareIdeen(z.liste, z.filter);
    const box = $('#liste');
    if (!sichtbar.length) {
      box.innerHTML = '<p class="ideen-leer">Keine Ideen in diesem Filter.</p>';
      return;
    }
    box.innerHTML = sichtbar.map(karteHtml).join('');
  }

  function zeige(an) {
    $('#login').hidden = an;
    $('#app').hidden = !an;
  }

  async function laden() {
    if (z.laedt) return;
    z.laedt = true;
    try {
      const { data, error } = await sb.from('content_ideen').select('*').order('created_at', { ascending: false });
      if (error) {
        const meldung = error.message || '';
        if (/does not exist|could not find the table|schema cache/i.test(meldung)) {
          banner('Die Ideen-Tabelle fehlt noch. Im SQL-Editor 0035_content_ideen.sql ausführen.', true);
          z.liste = [];
        } else {
          throw error;
        }
      } else {
        banner('');
        z.liste = data || [];
      }
      zeichneListe();
    } catch (e) {
      banner('Laden fehlgeschlagen: ' + ((e && e.message) || e), true);
    } finally {
      z.laedt = false;
    }
  }

  async function speichereNeu(ev) {
    ev.preventDefault();
    const gebaut = L.bauNeueIdeePayload({
      titel: $('#neuTitel').value,
      marke: $('#neuMarke').value,
      format: $('#neuFormat').value,
      prioritaet: $('#neuPrio').value,
      hook: $('#neuHook').value,
      skript: $('#neuSkript').value,
      quelle: $('#neuQuelle').value,
      erstellt_von: z.name || 'Team',
    });
    if (!gebaut.ok) { toast(gebaut.fehler); return; }
    const knopf = $('#ideeForm button[type="submit"]');
    knopf.disabled = true;
    const { data, error } = await sb.from('content_ideen').insert(gebaut.payload).select().single();
    knopf.disabled = false;
    if (error) { toast('Speichern fehlgeschlagen: ' + error.message); return; }
    z.liste.unshift(data);
    z.offen = String(data.id);
    $('#ideeForm').reset();
    fuelleNeuForm();
    $('#neuForm').hidden = true;
    toast('Idee gespeichert');
    zeichneListe();
  }

  async function setzeStatus(id, status) {
    const idee = z.liste.find((x) => String(x.id) === String(id));
    if (!idee || !L.istStatus(status)) return;
    const vorher = idee.status;
    idee.status = status;
    zeichneListe();
    const { error } = await sb.from('content_ideen').update({ status }).eq('id', id);
    if (error) {
      idee.status = vorher;
      zeichneListe();
      toast('Status fehlgeschlagen: ' + error.message);
    }
  }

  async function speichereNotiz(id) {
    const feld = document.querySelector('[data-notiz="' + id + '"]');
    const idee = z.liste.find((x) => String(x.id) === String(id));
    if (!feld || !idee) return;
    const notiz = String(feld.value || '').slice(0, L.MAX_NOTIZ);
    const vorher = idee.notiz;
    idee.notiz = notiz;
    const { error } = await sb.from('content_ideen').update({ notiz }).eq('id', id);
    if (error) {
      idee.notiz = vorher;
      toast('Notiz fehlgeschlagen: ' + error.message);
      return;
    }
    toast('Notiz gespeichert');
  }

  async function kopiereSkript(id) {
    const idee = z.liste.find((x) => String(x.id) === String(id));
    const text = (idee && (idee.skript || idee.hook || idee.titel)) || '';
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(text);
      } else {
        const ta = document.createElement('textarea');
        ta.value = text;
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        ta.remove();
      }
      toast('Skript kopiert');
    } catch (e) {
      toast('Kopieren fehlgeschlagen');
    }
  }

  function fuelleNeuForm() {
    $('#neuMarke').innerHTML = optionenHtml(L.MARKE_OPTIONEN, z.filter.marke || 'brand-a');
    $('#neuFormat').innerHTML = optionenHtml(L.FORMAT_OPTIONEN, z.filter.filter === 'zum_filmen' ? 'reel_filmen' : 'reel_filmen');
    $('#neuPrio').innerHTML = optionenHtml(L.PRIORITAET_OPTIONEN, 'normal');
  }

  async function start(session) {
    z.ich = session.user.id;
    const { data: darf } = await sb.rpc('ist_mitglied');
    if (!darf) {
      zeige(true);
      banner('Für dieses Konto ist der Ideen-Hub nicht freigegeben.', true);
      $('#liste').innerHTML = '';
      return;
    }
    const { data } = await sb.from('mitglieder').select('name').eq('user_id', z.ich).maybeSingle();
    z.name = (data && data.name) || 'Team';
    $('#ich').textContent = z.name || session.user.email || '';
    zeige(true);
    fuelleNeuForm();
    await laden();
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
    $('#theme').onclick = () => {
      const dunkel = document.documentElement.getAttribute('data-theme') === 'dark';
      document.documentElement.setAttribute('data-theme', dunkel ? 'light' : 'dark');
      try { localStorage.setItem('cf_theme', dunkel ? 'light' : 'dark'); } catch (err) { /* ohne Speicher weiter */ }
    };
    $('#logout').onclick = abmelden;
    $('#neuladen').onclick = () => laden();
    $('#neuKnopf').onclick = () => {
      $('#neuForm').hidden = !$('#neuForm').hidden;
      if (!$('#neuForm').hidden) $('#neuTitel').focus();
    };
    $('#neuZu').onclick = () => { $('#neuForm').hidden = true; };
    $('#ideeForm').addEventListener('submit', speichereNeu);
    $('#marken').addEventListener('click', (e) => {
      const b = e.target.closest('[data-marke]');
      if (!b) return;
      z.filter.marke = b.getAttribute('data-marke') || '';
      urlSchreiben();
      zeichneListe();
    });
    $('#zumFilmen').onclick = () => {
      z.filter.filter = z.filter.filter === 'zum_filmen' ? '' : 'zum_filmen';
      urlSchreiben();
      zeichneListe();
    };
    $('#formatFilter').onchange = () => {
      z.filter.format = $('#formatFilter').value || '';
      urlSchreiben();
      zeichneListe();
    };
    $('#statusFilter').addEventListener('click', (e) => {
      const b = e.target.closest('[data-status]');
      if (!b) return;
      z.filter.status = b.getAttribute('data-status') || 'offen';
      urlSchreiben();
      zeichneListe();
    });
    $('#suche').addEventListener('input', () => {
      z.filter.suche = $('#suche').value || '';
      urlSchreiben();
      zeichneListe();
    });
    $('#liste').addEventListener('click', (e) => {
      const auf = e.target.closest('[data-auf]');
      if (auf) {
        const id = auf.getAttribute('data-auf');
        z.offen = z.offen === id ? '' : id;
        zeichneListe();
        return;
      }
      const st = e.target.closest('[data-status-setzen]');
      if (st) { setzeStatus(st.getAttribute('data-id'), st.getAttribute('data-status-setzen')); return; }
      const kop = e.target.closest('[data-kopieren]');
      if (kop) { kopiereSkript(kop.getAttribute('data-kopieren')); return; }
      const notiz = e.target.closest('[data-notiz-speichern]');
      if (notiz) speichereNotiz(notiz.getAttribute('data-notiz-speichern'));
    });
    window.addEventListener('popstate', () => {
      z.filter = L.leseFilterAusSuche(location.search);
      zeichneListe();
    });
  }

  window.Ideen = {
    start, laden, stand: () => z,
    zeigenMitDaten(liste) {
      z.liste = liste || [];
      zeige(true);
      fuelleNeuForm();
      zeichneListe();
    },
  };

  bind();
  fuelleNeuForm();
  zeichneFilter();
  sb.auth.getSession().then(({ data }) => {
    if (data && data.session) start(data.session);
    else zeige(false);
  });
  sb.auth.onAuthStateChange((_ev, session) => {
    if (session) start(session);
    else zeige(false);
  });
})();
