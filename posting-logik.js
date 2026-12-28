/* Gemeinsame Regeln für die Posting-Planung (Browser) und den Publisher (Node).
   Nichts wird veröffentlicht, bevor ein Gründer freigegeben hat. Kanäle ohne automatische
   Schnittstelle werden beim Freigeben zu Aufgaben. Dieselbe Bedingung steht im Trigger
   posting_beitrag_pruefen (Migration 0023): official_api, automatisch, bestätigt, aktiv. */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.PostingLogik = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const MARKEN = ['brand-a', "brand-b", 'brand-c'];
  const VERO = {
    official_api: 'Schnittstelle',
    official_api_limited: 'Eingeschränkte Schnittstelle',
    manual: 'Von Hand',
  };
  const STATUS = {
    entwurf: 'Entwurf',
    freigegeben: 'Freigegeben',
    in_arbeit: 'Wird gepostet',
    veroeffentlicht: 'Veröffentlicht',
    fehlgeschlagen: 'Fehlgeschlagen',
    manuell: 'Aufgabe',
    abgelehnt: 'Abgelehnt',
  };
  const ANSCHLUSS = { aus: 'Aus', bereit: 'Bereit' };
  const PLATTFORM = {
    instagram: 'Instagram', linkedin: 'LinkedIn', substack: 'Substack', tiktok: 'TikTok',
    youtube: 'YouTube', bluesky: 'Bluesky', pinterest: 'Pinterest', mastodon: 'Mastodon',
    tumblr: 'Tumblr', reddit: 'Reddit', xing: 'Xing', hashnode: 'Hashnode', kick: 'Kick',
    podcast: 'Podcast', snapchat: 'Snapchat', medium: 'Medium', twitch: 'Twitch', x: 'X',
    resend: 'Resend-Newsletter',
  };

  function escapeHtml(s) {
    return (s == null ? '' : String(s)).replace(/[&<>"']/g, (c) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
    }[c]));
  }

  function gehtAnPublisher(kanal) {
    return !!(kanal && kanal.aktiv !== false && kanal.veroeffentlichung === 'official_api' && kanal.automatisch && kanal.bestaetigt);
  }

  function berlinVersatz(utcMillis) {
    const fmt = new Intl.DateTimeFormat('en-US', {
      timeZone: 'Europe/Berlin',
      hourCycle: 'h23',
      year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit',
    });
    const parts = {};
    for (const p of fmt.formatToParts(new Date(utcMillis))) {
      if (p.type !== 'literal') parts[p.type] = p.value;
    }
    const stunde = parts.hour === '24' ? 0 : Number(parts.hour);
    const alsUtc = Date.UTC(+parts.year, +parts.month - 1, +parts.day, stunde, +parts.minute, +parts.second);
    return alsUtc - utcMillis;
  }

  // Wandzeit in Berlin (JJJJ-MM-TTTHH:MM) nach UTC. Leer, wenn die Eingabe nicht passt.
  function berlinIso(lokal) {
    if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(lokal || '')) return '';
    const [datum, zeit] = lokal.split('T');
    const [y, m, d] = datum.split('-').map(Number);
    const [hh, mm] = zeit.split(':').map(Number);
    if (m < 1 || m > 12 || d < 1 || d > 31 || hh > 23 || mm > 59) return '';
    const wand = Date.UTC(y, m - 1, d, hh, mm, 0);
    let utc = wand - berlinVersatz(wand);
    utc = wand - berlinVersatz(utc);
    const probe = new Date(utc);
    if (Number.isNaN(probe.getTime())) return '';
    return probe.toISOString();
  }

  function formatBerlin(iso) {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    return new Intl.DateTimeFormat('de-DE', {
      timeZone: 'Europe/Berlin',
      day: '2-digit', month: '2-digit', year: 'numeric',
      hour: '2-digit', minute: '2-digit',
    }).format(d);
  }

  function feldBerlin(iso) {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    const fmt = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Europe/Berlin',
      hourCycle: 'h23',
      year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit',
    });
    const parts = {};
    for (const p of fmt.formatToParts(d)) {
      if (p.type !== 'literal') parts[p.type] = p.value;
    }
    const stunde = parts.hour === '24' ? '00' : parts.hour;
    return `${parts.year}-${parts.month}-${parts.day}T${stunde}:${parts.minute}`;
  }

  function sauber(text, geheimnisse) {
    let s = String(text == null ? '' : text);
    const liste = Array.isArray(geheimnisse) ? geheimnisse : [];
    for (const g of liste) {
      if (typeof g === 'string' && g.length >= 6) s = s.split(g).join('[entfernt]');
    }
    s = s.replace(/bearer\s+\S+/gi, 'Bearer [entfernt]');
    s = s.replace(/(token|passwort|secret|api_key|authorization)\s*[:=]\s*\S+/gi, '$1 [entfernt]');
    return s.replace(/\s+/g, ' ').trim().slice(0, 400);
  }

  function kopiertext(beitrag, links) {
    const teile = [];
    if (beitrag && beitrag.titel) teile.push(String(beitrag.titel).trim());
    if (beitrag && beitrag.text) teile.push(String(beitrag.text).trim());
    const extra = (links || []).map((x) => String(x).trim()).filter(Boolean);
    if (extra.length) teile.push(extra.join('\n'));
    return teile.join('\n\n');
  }

  function freigabePatch() { return { freigabe: 'freigegeben', pipeline: 'freigabe' }; }
  function ablehnenPatch() { return { freigabe: 'abgelehnt' }; }
  function zurAufgabePatch() { return { status: 'manuell' }; }
  function nochmalPatch() { return { status: 'freigegeben', ergebnis: '' }; }
  function veroeffentlichtPatch(notiz) {
    return { status: 'veroeffentlicht', ergebnis: notiz || 'Von Hand geprüft' };
  }

  function snapCaptionText(beitrag) {
    const z = (beitrag && beitrag.zusatz) || {};
    const teile = [];
    if (beitrag && beitrag.titel) teile.push(String(beitrag.titel).trim());
    if (beitrag && beitrag.text) teile.push(String(beitrag.text).trim());
    if (z.snap_link) teile.push(String(z.snap_link).trim());
    if (z.snap_tags) teile.push(String(z.snap_tags).trim());
    return teile.filter(Boolean).join('\n\n');
  }

  function medienLinksAusText(roh) {
    const zeilen = String(roh || '').split(/[\n,]+/).map((z) => z.trim()).filter(Boolean);
    if (!zeilen.length) return { ok: true, urls: [] };
    if (zeilen.length > 10) return { ok: false, grund: 'Höchstens 10 Medien-Links.' };
    const urls = [];
    for (const zeile of zeilen) {
      if (!/^https:\/\//.test(zeile) || zeile.length > 500) {
        return { ok: false, grund: 'Medien-Link nur als https' };
      }
      urls.push(zeile);
    }
    return { ok: true, urls };
  }

  function snapDownloads(medien) {
    return (Array.isArray(medien) ? medien : [])
      .filter((m) => m && (m.url || m.pfad))
      .map((m, i) => ({
        art: m.art || 'datei',
        name: String(m.name || (m.pfad && String(m.pfad).split('/').pop()) || ('medium-' + (i + 1))).slice(0, 120),
        url: typeof m.url === 'string' && /^https:\/\//.test(m.url) ? m.url : '',
        pfad: typeof m.pfad === 'string' ? m.pfad : '',
      }));
  }

  return {
    MARKEN, VERO, STATUS, ANSCHLUSS, PLATTFORM,
    escapeHtml, gehtAnPublisher, berlinIso, formatBerlin, feldBerlin, sauber, kopiertext,
    freigabePatch, ablehnenPatch, zurAufgabePatch, nochmalPatch, veroeffentlichtPatch,
    snapCaptionText, snapDownloads, medienLinksAusText,
  };
});
