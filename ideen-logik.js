/* Regeln für den Ideen-Hub: Filter, Sortierung, Payload und XSS-sichere Texte.
   Browser und Node nutzen dieselbe Datei. Keine Zugangsdaten, keine Netzaufrufe. */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.IdeenLogik = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const MARKE_OPTIONEN = [
    { id: 'brand-b', label: 'Brand B' },
    { id: 'brand-c', label: 'Brand C' },
    { id: 'brand-a', label: 'Brand A' },
  ];
  const FORMAT_OPTIONEN = [
    { id: 'reel_filmen', label: 'Reel (Filmen)' },
    { id: 'reel_animiert', label: 'Reel (Animiert)' },
    { id: 'karussell', label: 'Karussell' },
    { id: 'text_post', label: 'Text-Post' },
    { id: 'newsletter', label: 'Newsletter' },
    { id: 'sonstiges', label: 'Sonstiges' },
  ];
  const STATUS_OPTIONEN = [
    { id: 'neu', label: 'Neu' },
    { id: 'will_filmen', label: 'Will ich filmen' },
    { id: 'in_produktion', label: 'In Produktion' },
    { id: 'umgesetzt', label: 'Umgesetzt' },
    { id: 'verworfen', label: 'Verworfen' },
  ];
  const PRIORITAET_OPTIONEN = [
    { id: 'hoch', label: 'Hoch' },
    { id: 'normal', label: 'Normal' },
    { id: 'niedrig', label: 'Niedrig' },
  ];
  const STATUS_OFFEN = ['neu', 'will_filmen', 'in_produktion'];
  const PRIO_RANG = { hoch: 0, normal: 1, niedrig: 2 };
  const MAX_TITEL = 200;
  const MAX_HOOK = 500;
  const MAX_SKRIPT = 20000;
  const MAX_QUELLE = 800;
  const MAX_NOTIZ = 2000;
  const MAX_ERSTELLT = 80;

  function text(v) {
    return String(v == null ? '' : v).trim();
  }

  function escapeHtml(s) {
    return (s == null ? '' : String(s)).replace(/[&<>"']/g, (c) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
    }[c]));
  }

  function optionLabel(liste, id) {
    const treffer = liste.find((o) => o.id === id);
    return treffer ? treffer.label : String(id || '');
  }

  function markeLabel(id) { return optionLabel(MARKE_OPTIONEN, id); }
  function formatLabel(id) { return optionLabel(FORMAT_OPTIONEN, id); }
  function statusLabel(id) { return optionLabel(STATUS_OPTIONEN, id); }
  function prioritaetLabel(id) { return optionLabel(PRIORITAET_OPTIONEN, id); }

  function istMarke(v) { return MARKE_OPTIONEN.some((o) => o.id === v); }
  function istFormat(v) { return FORMAT_OPTIONEN.some((o) => o.id === v); }
  function istStatus(v) { return STATUS_OPTIONEN.some((o) => o.id === v); }
  function istPrioritaet(v) { return PRIORITAET_OPTIONEN.some((o) => o.id === v); }

  function quelleSicher(roh) {
    const t = text(roh);
    if (!t) return { ok: true, wert: '' };
    if (t.length > MAX_QUELLE) return { ok: false, fehler: 'Quelle ist zu lang' };
    if (/[\u0000-\u001f]/.test(t)) return { ok: false, fehler: 'Quelle ist ungültig' };
    let url;
    try { url = new URL(t); } catch (e) {
      return { ok: false, fehler: 'Quelle nur mit http oder https' };
    }
    if (url.protocol !== 'http:' && url.protocol !== 'https:') {
      return { ok: false, fehler: 'Quelle nur mit http oder https' };
    }
    if (!url.hostname) return { ok: false, fehler: 'Quelle nur mit http oder https' };
    return { ok: true, wert: url.href };
  }

  function sucheTrifft(idee, suche) {
    const q = text(suche).toLowerCase();
    if (!q) return true;
    const felder = [idee && idee.titel, idee && idee.hook, idee && idee.skript, idee && idee.erstellt_von];
    return felder.some((f) => String(f == null ? '' : f).toLowerCase().includes(q));
  }

  function statusPasst(idee, status) {
    const s = text(status);
    if (!s || s === 'offen' || s === 'alle_offen') return STATUS_OFFEN.includes(idee.status);
    if (s === 'alle') return true;
    return idee.status === s;
  }

  function filterIdeen(liste, filter) {
    const f = filter || {};
    const marke = text(f.marke);
    const format = text(f.format);
    const status = text(f.status);
    const schnell = text(f.filter);
    const suche = f.suche != null ? f.suche : f.q;
    const statusExplizit = !!(status && status !== 'offen' && status !== 'alle_offen');
    return (Array.isArray(liste) ? liste : []).filter((idee) => {
      if (!idee) return false;
      if (marke && idee.marke !== marke) return false;
      if (format && idee.format !== format) return false;
      if (schnell === 'zum_filmen') {
        if (idee.format !== 'reel_filmen') return false;
        if (!statusExplizit && (idee.status === 'verworfen' || idee.status === 'umgesetzt')) return false;
      }
      if (!statusPasst(idee, status || (schnell === 'zum_filmen' ? 'offen' : 'offen'))) {
        if (status === 'alle') return sucheTrifft(idee, suche);
        return false;
      }
      return sucheTrifft(idee, suche);
    });
  }

  function sortiereIdeen(liste) {
    return (Array.isArray(liste) ? liste.slice() : []).sort((a, b) => {
      const pa = PRIO_RANG[a && a.prioritaet] != null ? PRIO_RANG[a.prioritaet] : 1;
      const pb = PRIO_RANG[b && b.prioritaet] != null ? PRIO_RANG[b.prioritaet] : 1;
      if (pa !== pb) return pa - pb;
      const ta = Date.parse(a && a.created_at) || 0;
      const tb = Date.parse(b && b.created_at) || 0;
      if (tb !== ta) return tb - ta;
      return (Number(b && b.id) || 0) - (Number(a && a.id) || 0);
    });
  }

  function sichtbareIdeen(liste, filter) {
    return sortiereIdeen(filterIdeen(liste, filter));
  }

  function bauNeueIdeePayload(eingabe) {
    const e = eingabe || {};
    const titel = text(e.titel);
    const marke = text(e.marke);
    const format = text(e.format);
    if (!titel) return { ok: false, fehler: 'Titel fehlt' };
    if (titel.length > MAX_TITEL) return { ok: false, fehler: 'Titel ist zu lang' };
    if (!istMarke(marke)) return { ok: false, fehler: 'Marke fehlt' };
    if (!istFormat(format)) return { ok: false, fehler: 'Format fehlt' };
    const prioritaet = text(e.prioritaet) || 'normal';
    if (!istPrioritaet(prioritaet)) return { ok: false, fehler: 'Priorität ist ungültig' };
    const quelle = quelleSicher(e.quelle);
    if (!quelle.ok) return quelle;
    const hook = text(e.hook).slice(0, MAX_HOOK);
    const skript = String(e.skript == null ? '' : e.skript).replace(/\r\n/g, '\n').slice(0, MAX_SKRIPT);
    const notiz = String(e.notiz == null ? '' : e.notiz).replace(/\r\n/g, '\n').slice(0, MAX_NOTIZ);
    const erstellt = text(e.erstellt_von) || 'brand-a';
    return {
      ok: true,
      payload: {
        marke,
        format,
        status: 'neu',
        titel,
        hook,
        skript,
        quelle: quelle.wert,
        erstellt_von: erstellt.slice(0, MAX_ERSTELLT) || 'brand-a',
        prioritaet,
        notiz,
      },
    };
  }

  function inlineMarkdown(escaped) {
    return escaped
      .replace(/`([^`]+)`/g, '<code>$1</code>')
      .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
      .replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<em>$2</em>');
  }

  function formatTextHtml(roh) {
    const src = String(roh == null ? '' : roh).replace(/\r\n/g, '\n');
    if (!src.trim()) return '';
    const zeilen = src.split('\n');
    const out = [];
    let liste = '';
    function zu() {
      if (!liste) return;
      out.push(liste === 'ol' ? '</ol>' : '</ul>');
      liste = '';
    }
    for (const z of zeilen) {
      const escaped = escapeHtml(z);
      let m;
      if ((m = escaped.match(/^\s*[-*]\s+(.*)$/))) {
        if (liste !== 'ul') { zu(); out.push('<ul>'); liste = 'ul'; }
        out.push('<li>' + inlineMarkdown(m[1]) + '</li>');
      } else if ((m = escaped.match(/^\s*\d+[.)]\s+(.*)$/))) {
        if (liste !== 'ol') { zu(); out.push('<ol>'); liste = 'ol'; }
        out.push('<li>' + inlineMarkdown(m[1]) + '</li>');
      } else if (!escaped.trim()) {
        zu();
      } else {
        zu();
        out.push('<p>' + inlineMarkdown(escaped) + '</p>');
      }
    }
    zu();
    return out.join('');
  }

  function kuerze(s, n) {
    const t = String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
    if (t.length <= n) return t;
    return t.slice(0, Math.max(0, n - 1)).trimEnd() + '…';
  }

  function leseFilterAusSuche(suche) {
    const p = new URLSearchParams(String(suche || '').replace(/^\?/, ''));
    const marke = text(p.get('marke'));
    const format = text(p.get('format'));
    const status = text(p.get('status'));
    const filter = text(p.get('filter'));
    return {
      marke: istMarke(marke) ? marke : '',
      format: istFormat(format) ? format : '',
      status: (status === 'alle' || status === 'offen' || istStatus(status)) ? status : 'offen',
      filter: filter === 'zum_filmen' ? 'zum_filmen' : '',
      suche: text(p.get('q')),
    };
  }

  function schreibeFilterInSuche(filter) {
    const f = filter || {};
    const p = new URLSearchParams();
    if (istMarke(f.marke)) p.set('marke', f.marke);
    if (f.filter === 'zum_filmen') p.set('filter', 'zum_filmen');
    if (istFormat(f.format)) p.set('format', f.format);
    const status = text(f.status) || 'offen';
    if (status && status !== 'offen') p.set('status', status);
    if (text(f.suche)) p.set('q', text(f.suche));
    const s = p.toString();
    return s ? '?' + s : '';
  }

  function kpis(liste) {
    const alle = Array.isArray(liste) ? liste : [];
    return {
      gesamt: alle.length,
      offen: alle.filter((i) => STATUS_OFFEN.includes(i.status)).length,
      zumFilmen: alle.filter((i) => i.format === 'reel_filmen' && STATUS_OFFEN.includes(i.status)).length,
      hoch: alle.filter((i) => i.prioritaet === 'hoch' && STATUS_OFFEN.includes(i.status)).length,
    };
  }

  return {
    MARKE_OPTIONEN, FORMAT_OPTIONEN, STATUS_OPTIONEN, PRIORITAET_OPTIONEN,
    STATUS_OFFEN, MAX_TITEL, MAX_HOOK, MAX_SKRIPT, MAX_QUELLE, MAX_NOTIZ,
    escapeHtml, markeLabel, formatLabel, statusLabel, prioritaetLabel,
    istMarke, istFormat, istStatus, istPrioritaet, quelleSicher,
    filterIdeen, sortiereIdeen, sichtbareIdeen, bauNeueIdeePayload,
    formatTextHtml, kuerze, leseFilterAusSuche, schreibeFilterInSuche, kpis,
  };
});
