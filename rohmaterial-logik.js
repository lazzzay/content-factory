/* Regeln für den Rohmaterial-Eingang: Dateiprüfung, Statuswechsel, Blob-Stand.
   Browser und Node nutzen dieselbe Datei. Keine Zugangsdaten, keine Netzaufrufe. */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.RohmaterialLogik = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const STATUS = ['neu', 'in_bearbeitung', 'geschnitten', 'eingeplant', 'verworfen'];
  const STATUS_LABEL = {
    neu: 'neu',
    in_bearbeitung: 'in Bearbeitung',
    geschnitten: 'geschnitten',
    eingeplant: 'eingeplant',
    verworfen: 'verworfen',
  };
  const MARKEN = ['', 'brand-a', 'brand-b', 'brand-c'];
  const STANDARD_NOTIZ = 'Unsortiert / Auto';
  const MAX_DATEINAME = 240;
  const MAX_NOTIZ = 2000;
  const MAX_MARKE = 40;
  const MAX_BYTES = 5 * 1024 * 1024 * 1024 * 1024; // 5 TB, Obergrenze von Vercel Blob
  const ERLAUBTE_ENDUNGEN = ['.mov', '.mp4', '.m4v', '.webm'];
  const ERLAUBTE_TYPEN = [
    'video/quicktime',
    'video/mp4',
    'video/x-m4v',
    'video/webm',
    'application/octet-stream',
  ];
  const PFAD_PREFIX = 'eingang/';

  function text(v) {
    return String(v == null ? '' : v).trim();
  }

  function dateinameSauber(name) {
    const roh = text(name).replace(/[/\\]/g, '_').replace(/[\u0000-\u001f]/g, '');
    return roh.slice(0, MAX_DATEINAME) || 'video.mov';
  }

  function endungVon(name) {
    const n = dateinameSauber(name).toLowerCase();
    const i = n.lastIndexOf('.');
    return i >= 0 ? n.slice(i) : '';
  }

  function typVon(datei) {
    const typ = text(datei && (datei.type || datei.content_type)).toLowerCase();
    if (typ) return typ;
    const endung = endungVon(datei && (datei.name || datei.original_filename));
    if (endung === '.mov') return 'video/quicktime';
    if (endung === '.m4v') return 'video/x-m4v';
    if (endung === '.webm') return 'video/webm';
    if (endung === '.mp4') return 'video/mp4';
    return 'application/octet-stream';
  }

  function typErlaubt(typ, dateiname) {
    const t = text(typ).toLowerCase();
    if (ERLAUBTE_TYPEN.includes(t)) return true;
    if (t.startsWith('video/')) return true;
    if (!t || t === 'application/octet-stream') {
      return ERLAUBTE_ENDUNGEN.includes(endungVon(dateiname));
    }
    return false;
  }

  function istVideo(datei) {
    if (!datei) return false;
    return typErlaubt(datei.type || datei.content_type, datei.name || datei.original_filename);
  }

  function pruefeDatei(datei) {
    if (!datei) return { ok: false, fehler: 'Keine Datei' };
    if (!istVideo(datei)) return { ok: false, fehler: 'Nur Videos (MOV, MP4, M4V)' };
    const groesse = Number(datei.size != null ? datei.size : datei.size_bytes);
    if (!Number.isFinite(groesse) || groesse <= 0) return { ok: false, fehler: 'Leere Datei' };
    return {
      ok: true,
      dateiname: dateinameSauber(datei.name || datei.original_filename),
      content_type: typVon(datei),
      groesse,
    };
  }

  function notizSauber(notiz) {
    const n = text(notiz);
    return (n || STANDARD_NOTIZ).slice(0, MAX_NOTIZ);
  }

  function markeSauber(marke) {
    const m = text(marke).slice(0, MAX_MARKE);
    return m || null;
  }

  function statusOk(status) {
    return STATUS.includes(text(status));
  }

  function statusWechsel(von, nach) {
    const a = text(von);
    const b = text(nach);
    if (!statusOk(b)) return { ok: false, fehler: 'Unbekannter Status' };
    if (!a) return { ok: true, status: b };
    if (!statusOk(a)) return { ok: false, fehler: 'Unbekannter Ausgangsstatus' };
    return { ok: true, status: b };
  }

  function patchFelder(eingabe) {
    const src = eingabe && typeof eingabe === 'object' ? eingabe : {};
    const out = {};
    if (Object.prototype.hasOwnProperty.call(src, 'status')) {
      if (!statusOk(src.status)) return { ok: false, fehler: 'Unbekannter Status' };
      out.status = text(src.status);
    }
    if (Object.prototype.hasOwnProperty.call(src, 'marke')) out.marke = markeSauber(src.marke);
    if (Object.prototype.hasOwnProperty.call(src, 'notiz')) out.notiz = notizSauber(src.notiz);
    if (Object.prototype.hasOwnProperty.call(src, 'processed_at')) {
      const p = src.processed_at;
      if (p == null || p === '') out.processed_at = null;
      else if (typeof p === 'string' && !Number.isNaN(Date.parse(p))) out.processed_at = p;
      else return { ok: false, fehler: 'processed_at ist kein Zeitpunkt' };
    }
    if (!Object.keys(out).length) return { ok: false, fehler: 'Keine erlaubten Felder' };
    if (out.status && out.status !== 'neu' && out.processed_at === undefined) {
      out.processed_at = new Date().toISOString();
    }
    if (out.status === 'neu' && out.processed_at === undefined) out.processed_at = null;
    return { ok: true, felder: out };
  }

  function blobStand(env) {
    const e = env || {};
    const fehlend = [];
    if (!text(e.BLOB_READ_WRITE_TOKEN)) fehlend.push('BLOB_READ_WRITE_TOKEN');
    return { bereit: fehlend.length === 0, fehlend };
  }

  function pfadFuer(dateiname) {
    const sicher = dateinameSauber(dateiname).replace(/[^A-Za-z0-9._-]+/g, '_');
    return PFAD_PREFIX + sicher;
  }

  function pfadOk(pathname) {
    const p = text(pathname);
    if (!p.startsWith(PFAD_PREFIX)) return false;
    if (p.includes('..') || p.includes('\\') || p.startsWith('/')) return false;
    return p.length <= 300;
  }

  function clientPayloadLesen(roh) {
    if (!roh) return { ok: true, daten: {} };
    try {
      const daten = typeof roh === 'string' ? JSON.parse(roh) : roh;
      if (!daten || typeof daten !== 'object' || Array.isArray(daten)) {
        return { ok: false, fehler: 'Ungültige Zusatzdaten' };
      }
      return {
        ok: true,
        daten: {
          original_filename: dateinameSauber(daten.original_filename || daten.dateiname || ''),
          content_type: text(daten.content_type),
          size_bytes: Number(daten.size_bytes) || 0,
          notiz: notizSauber(daten.notiz),
          marke: markeSauber(daten.marke),
        },
      };
    } catch (e) {
      return { ok: false, fehler: 'Ungültige Zusatzdaten' };
    }
  }

  function eintragAusUpload(blob, payload) {
    const extra = clientPayloadLesen(payload);
    const daten = extra.ok ? extra.daten : {};
    const name = dateinameSauber(daten.original_filename || (blob && blob.pathname) || 'video.mov');
    const typ = text((blob && blob.contentType) || daten.content_type) || typVon({ name });
    const groesse = Number(daten.size_bytes) || 0;
    return {
      original_filename: name,
      blob_url: text(blob && blob.url),
      blob_pathname: text(blob && blob.pathname),
      content_type: typ,
      size_bytes: groesse,
      marke: daten.marke || null,
      notiz: notizSauber(daten.notiz),
      status: 'neu',
    };
  }

  function eintragPruefen(eingabe) {
    const src = eingabe && typeof eingabe === 'object' ? eingabe : {};
    const dateiname = dateinameSauber(src.original_filename);
    const pathname = text(src.blob_pathname);
    const url = text(src.blob_url);
    const groesse = Number(src.size_bytes);
    if (!pfadOk(pathname)) return { ok: false, fehler: 'Ungültiger Blob-Pfad' };
    if (!url.startsWith('https://') || url.length > 800) return { ok: false, fehler: 'Ungültige Blob-Adresse' };
    if (!Number.isFinite(groesse) || groesse <= 0) return { ok: false, fehler: 'Ungültige Dateigröße' };
    if (!typErlaubt(src.content_type, dateiname)) return { ok: false, fehler: 'Nur Videos (MOV, MP4, M4V)' };
    return {
      ok: true,
      zeile: {
        original_filename: dateiname,
        blob_url: url,
        blob_pathname: pathname,
        content_type: typVon({ type: src.content_type, name: dateiname }),
        size_bytes: Math.round(groesse),
        marke: markeSauber(src.marke),
        notiz: notizSauber(src.notiz),
        status: 'neu',
      },
    };
  }

  function mb(bytes) {
    const n = Number(bytes) || 0;
    if (n < 10 * 1024 * 1024) return (n / (1024 * 1024)).toFixed(1);
    return String(Math.round(n / (1024 * 1024)));
  }

  function tempoText(bytesProSek) {
    const n = Number(bytesProSek) || 0;
    if (n <= 0) return '';
    if (n < 1024 * 1024) return (n / 1024).toFixed(0) + ' KB/s';
    return (n / (1024 * 1024)).toFixed(1) + ' MB/s';
  }

  function fortschrittStand(geladen, gesamt, begonnenMs, jetztMs) {
    const g = Math.max(0, Number(geladen) || 0);
    const s = Math.max(0, Number(gesamt) || 0);
    const pct = s > 0 ? Math.min(100, Math.round((g / s) * 1000) / 10) : 0;
    const dauer = Math.max(0.001, ((jetztMs || Date.now()) - (begonnenMs || Date.now())) / 1000);
    return {
      prozent: pct,
      geladen_mb: mb(g),
      gesamt_mb: mb(s),
      tempo: tempoText(g / dauer),
    };
  }

  function listeMitDownload(zeilen) {
    return (zeilen || []).map((z) => ({
      ...z,
      download_url: z && z.id != null ? '/api/rohmaterial/' + z.id + '/download' : '',
    }));
  }

  function escapeHtml(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
    }[c]));
  }

  function markeOptionen(aktuell) {
    const ist = text(aktuell);
    const werte = MARKEN.slice();
    if (ist && !werte.includes(ist)) werte.push(ist);
    return werte.map((m) => {
      const label = m || 'keine';
      const sel = ist === m ? ' selected' : '';
      return '<option value="' + escapeHtml(m) + '"' + sel + '>' + escapeHtml(label) + '</option>';
    }).join('');
  }

  function speicherBody(bisher, eingabe) {
    const src = eingabe && typeof eingabe === 'object' ? eingabe : {};
    const body = { notiz: String(src.notiz == null ? '' : src.notiz) };
    const neuMarke = text(src.marke);
    const altMarke = text(bisher && bisher.marke);
    if (neuMarke !== altMarke) body.marke = src.marke == null ? '' : String(src.marke);
    return body;
  }

  function markeLabel(marke) {
    const m = text(marke);
    if (!m) return 'ohne Marke';
    if (m === 'brand-a') return 'brand-a';
    return m;
  }

  function zeilenHtml(eintraege, zeitText) {
    const liste = eintraege || [];
    if (!liste.length) return '<p class="leer">Noch kein Rohmaterial eingegangen.</p>';
    return liste.map((e) => {
      const status = STATUS_LABEL[e.status] || e.status || '';
      const id = escapeHtml(String(e.id));
      const zeit = typeof zeitText === 'function' ? zeitText(e.created_at) : (e.created_at || '');
      const notiz = e.notiz == null ? '' : String(e.notiz);
      return '<button type="button" class="roh-zeile" data-oeffnen="' + id + '">'
        + '<span class="cms-thumb">Video</span>'
        + '<span><b>' + escapeHtml(e.original_filename) + '</b>'
        + '<small>' + escapeHtml(markeLabel(e.marke)) + ' · ' + escapeHtml(mb(e.size_bytes)) + ' MB · '
        + escapeHtml(zeit) + (notiz ? ' · ' + escapeHtml(notiz.slice(0, 72)) : '') + '</small></span>'
        + '<span class="cms-status">' + escapeHtml(status) + '</span>'
        + '</button>';
    }).join('');
  }

  function hmacHex(secret, nachricht) {
    try {
      const crypto = typeof process !== 'undefined' && process.getBuiltinModule
        ? process.getBuiltinModule('crypto')
        : null;
      if (!crypto) return '';
      return crypto.createHmac('sha256', String(secret || '')).update(String(nachricht || '')).digest('hex');
    } catch (e) {
      return '';
    }
  }

  function vorschauTicket(id, secret, expMs, pfad) {
    const exp = String(Math.round(Number(expMs) || 0));
    const pf = text(pfad);
    const sig = hmacHex(secret, String(id) + '|' + exp + '|' + pf);
    return exp + '.' + sig;
  }

  function vorschauTicketOk(id, ticket, secret, pfad, jetztMs) {
    const roh = text(ticket);
    const punkt = roh.indexOf('.');
    if (punkt < 1) return false;
    const exp = roh.slice(0, punkt);
    const sig = roh.slice(punkt + 1);
    if (!/^\d+$/.test(exp) || !/^[0-9a-f]+$/i.test(sig)) return false;
    if (Number(exp) < (jetztMs || Date.now())) return false;
    const soll = hmacHex(secret, String(id) + '|' + exp + '|' + text(pfad));
    if (!soll || soll.length !== sig.length) return false;
    try {
      const crypto = process.getBuiltinModule('crypto');
      return crypto.timingSafeEqual(Buffer.from(soll, 'hex'), Buffer.from(sig, 'hex'));
    } catch (e) {
      return soll === sig;
    }
  }

  function vorschauHtml(eintrag) {
    const e = eintrag || {};
    const id = escapeHtml(String(e.id == null ? '' : e.id));
    const name = escapeHtml(e.original_filename || 'Video');
    return '<div class="cms-vorschau cms-vorschau-video">'
      + '<video controls playsinline preload="metadata" data-vorschau="' + id + '" title="' + name + '"></video>'
      + '<a class="cms-vorschau-link" data-vorschau-tab="' + id + '" href="#" target="_blank" rel="noopener">Im neuen Tab öffnen</a>'
      + '<p class="cms-notiz" data-vorschau-stand="' + id + '">Video wird geladen …</p>'
      + '</div>';
  }

  function kartenHtml(eintraege, zeitText) {
    const liste = eintraege || [];
    if (!liste.length) return '<p class="leer">Noch kein Rohmaterial eingegangen.</p>';
    return liste.map((e) => {
      const status = STATUS_LABEL[e.status] || e.status || '';
      const id = escapeHtml(String(e.id));
      const notiz = e.notiz == null ? '' : String(e.notiz);
      const zeit = typeof zeitText === 'function' ? zeitText(e.created_at) : (e.created_at || '');
      return '<article class="karte" data-eintrag="' + id + '">'
        + vorschauHtml(e)
        + '<b>' + escapeHtml(e.original_filename) + '</b>'
        + '<div class="meta">' + escapeHtml(mb(e.size_bytes)) + ' MB · '
        + escapeHtml(zeit) + ' · '
        + '<span class="status">' + escapeHtml(status) + '</span>'
        + '</div>'
        + '<label class="notizfeld">Marke'
        + '<select data-marke="' + id + '" aria-label="Marke">' + markeOptionen(e.marke) + '</select>'
        + '</label>'
        + '<label class="notizfeld">Notiz / Anforderungen ans Cutter-Team'
        + '<textarea data-notiz="' + id + '" maxlength="' + MAX_NOTIZ + '" rows="3">' + escapeHtml(notiz) + '</textarea>'
        + '</label>'
        + '<div class="aktionen">'
        + '<button class="tbtn mini" type="button" data-dl="' + id + '">Laden</button>'
        + '<button class="tbtn mini accent" type="button" data-save="' + id + '">Speichern</button>'
        + '<span class="speicherstand" data-stand="' + id + '" role="status"></span>'
        + '</div></article>';
    }).join('');
  }

  return {
    STATUS,
    STATUS_LABEL,
    MARKEN,
    STANDARD_NOTIZ,
    ERLAUBTE_TYPEN,
    MAX_BYTES,
    MAX_NOTIZ,
    PFAD_PREFIX,
    dateinameSauber,
    typVon,
    typErlaubt,
    istVideo,
    pruefeDatei,
    notizSauber,
    markeSauber,
    statusOk,
    statusWechsel,
    patchFelder,
    blobStand,
    pfadFuer,
    pfadOk,
    clientPayloadLesen,
    eintragAusUpload,
    eintragPruefen,
    mb,
    tempoText,
    fortschrittStand,
    listeMitDownload,
    escapeHtml,
    speicherBody,
    kartenHtml,
    zeilenHtml,
    vorschauHtml,
    vorschauTicket,
    vorschauTicketOk,
  };
});
