/* Cloud-Automatik: Tagesdeckung, Slot-Briefe, Freigabe-Tor und Plattform-Bereitschaft.
   Läuft im Browser (Dashboard) und in Node (Vercel-Lauf). Sendet selbst nichts.
   Nichts geht raus, bevor freigabe = freigegeben ist. Slot-Briefe sind keine fertigen Beiträge. */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.CloudAutomatikLogik = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const SLOT_MARKE = '[SLOT-BRIEF Cloud-Automatik]';
  const TAGE = 7;
  const MAX_BRIEFE = 40;
  const SLOT_STUNDE = '18:00';
  const MARKEN = [
    { id: 'brand-a', label: 'Brand A', sprache: 'de', spracheLabel: 'Deutsch' },
    { id: 'brand-b', label: 'Brand B', sprache: 'de', spracheLabel: 'Deutsch' },
    { id: 'brand-c', label: 'Brand C', sprache: 'en', spracheLabel: 'English' },
  ];
  const PLATTFORM = {
    instagram: 'Instagram', linkedin: 'LinkedIn', substack: 'Substack', tiktok: 'TikTok',
    youtube: 'YouTube', bluesky: 'Bluesky', pinterest: 'Pinterest', mastodon: 'Mastodon',
    tumblr: 'Tumblr', reddit: 'Reddit', xing: 'Xing', hashnode: 'Hashnode', kick: 'Kick',
    podcast: 'Podcast', snapchat: 'Snapchat', medium: 'Medium', twitch: 'Twitch', x: 'X',
    resend: 'Resend-Newsletter',
  };
  const FORMAT = {
    instagram: 'Reel', tiktok: 'TikTok', youtube: 'YouTube', linkedin: 'LinkedIn',
    substack: 'Substack', x: 'X',
  };

  function markeVon(id) {
    return MARKEN.find((m) => m.id === id) || { id: id || '', label: id || '', sprache: 'de', spracheLabel: 'Deutsch' };
  }

  function spracheFuer(marke) {
    return markeVon(marke).sprache;
  }

  function berlinTag(isoOderDate) {
    const d = isoOderDate instanceof Date ? isoOderDate : new Date(isoOderDate);
    if (Number.isNaN(d.getTime())) return '';
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Europe/Berlin', year: 'numeric', month: '2-digit', day: '2-digit',
    }).format(d);
  }

  function plusTage(tag, n) {
    const [y, m, d] = String(tag || '').split('-').map(Number);
    if (!y || !m || !d) return '';
    return new Date(Date.UTC(y, m - 1, d + Number(n || 0), 12)).toISOString().slice(0, 10);
  }

  function tageAb(heute, anzahl) {
    const n = Math.max(1, Math.min(14, Number(anzahl) || TAGE));
    return Array.from({ length: n }, (_, i) => plusTage(heute, i));
  }

  function berlinVersatz(utcMillis) {
    const fmt = new Intl.DateTimeFormat('en-US', {
      timeZone: 'Europe/Berlin', hourCycle: 'h23',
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

  function slotIso(tag, uhr) {
    const lokal = String(tag || '') + 'T' + (uhr || SLOT_STUNDE);
    if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(lokal)) return '';
    const [datum, zeit] = lokal.split('T');
    const [y, m, d] = datum.split('-').map(Number);
    const [hh, mm] = zeit.split(':').map(Number);
    const wand = Date.UTC(y, m - 1, d, hh, mm, 0);
    let utc = wand - berlinVersatz(wand);
    utc = wand - berlinVersatz(utc);
    return new Date(utc).toISOString();
  }

  function istSlotBrief(beitrag) {
    const text = String((beitrag && beitrag.text) || '');
    const titel = String((beitrag && beitrag.titel) || '');
    return text.startsWith(SLOT_MARKE) || titel.startsWith('Slot-Brief ');
  }

  function hatInhalt(beitrag) {
    if (!beitrag) return false;
    const text = String(beitrag.text || '').trim();
    const medien = Array.isArray(beitrag.medien) ? beitrag.medien : [];
    return !!(text || medien.length);
  }

  function istFertigerBeitrag(beitrag) {
    if (!beitrag || beitrag.status === 'abgelehnt') return false;
    if (istSlotBrief(beitrag)) return false;
    return hatInhalt(beitrag);
  }

  function darfSenden(beitrag, jetzt) {
    if (!beitrag) return { ok: false, grund: 'Beitrag fehlt' };
    if (beitrag.freigabe !== 'freigegeben') {
      return { ok: false, grund: 'Ohne Freigabe veröffentlicht der Cloud-Lauf nichts' };
    }
    if (beitrag.status !== 'freigegeben') {
      return { ok: false, grund: 'Nur freigegebene, wartende Beiträge gehen an den Publisher' };
    }
    if (istSlotBrief(beitrag)) {
      return { ok: false, grund: 'Slot-Brief ist noch kein fertiger Beitrag' };
    }
    const wenn = new Date(beitrag.geplant_fuer);
    const jetztD = jetzt instanceof Date ? jetzt : new Date(jetzt || Date.now());
    if (Number.isNaN(wenn.getTime()) || wenn > jetztD) {
      return { ok: false, grund: 'Noch nicht fällig' };
    }
    return { ok: true, grund: '' };
  }

  function formatFuer(kanal) {
    const code = kanal && kanal.plattform_code;
    return FORMAT[code] || '';
  }

  function briefText(kanal, tag) {
    const marke = markeVon(kanal && kanal.marke);
    const plattform = PLATTFORM[kanal && kanal.plattform_code] || (kanal && kanal.plattform) || '';
    const spracheHinweis = marke.sprache === 'en'
      ? 'Write the finished post in English. brand-c stays English only.'
      : 'Fertigen Beitrag auf Deutsch schreiben.';
    return [
      SLOT_MARKE,
      'Marke: ' + marke.label + ' (' + (kanal && kanal.marke) + ')',
      'Sprache: ' + marke.spracheLabel,
      'Kanal: ' + plattform + ' ' + ((kanal && kanal.handle) || ''),
      'Format: ' + formatFuer(kanal),
      'Tag: ' + tag + ' ' + SLOT_STUNDE + ' Berlin',
      '',
      spracheHinweis,
      'Leitplanken: Brand A und Brand B auf Deutsch, Brand C auf Englisch.',
      'Das Content-Team ersetzt diesen Platzhalter durch einen fertigen Beitrag.',
      'Nichts geht raus, bevor ein Gründer freigibt.',
    ].join('\n');
  }

  function briefZeile(kanal, tag, hatPipeline) {
    const zeile = {
      kanal_id: kanal.id,
      geplant_fuer: slotIso(tag, SLOT_STUNDE),
      titel: 'Slot-Brief ' + (kanal.handle || kanal.id) + ' ' + tag,
      text: briefText(kanal, tag),
      medien: [],
    };
    if (hatPipeline) {
      zeile.pipeline = 'entwurf';
      zeile.format = formatFuer(kanal);
      zeile.sprache = spracheFuer(kanal.marke);
      zeile.qc_notiz = 'Cloud-Automatik Slot-Brief. Noch kein fertiger Beitrag.';
    }
    return zeile;
  }

  function beitraegeAmTag(beitraege, kanalId, tag) {
    return (beitraege || []).filter((b) => String(b.kanal_id) === String(kanalId) && berlinTag(b.geplant_fuer) === tag);
  }

  function slotStand(kanal, beitraege, tag) {
    const liste = beitraegeAmTag(beitraege, kanal.id, tag);
    if (liste.some(istFertigerBeitrag)) return 'gefuellt';
    if (liste.some((b) => b.status !== 'abgelehnt' && istSlotBrief(b))) return 'brief';
    if (liste.some((b) => b.status !== 'abgelehnt')) return 'angefangen';
    return 'luecke';
  }

  function deckungFuerTag(kanaele, beitraege, tag) {
    const aktiv = (kanaele || []).filter((k) => k && k.aktiv !== false);
    const zeilen = aktiv.map((k) => ({ kanal: k, stand: slotStand(k, beitraege, tag) }));
    const gefuellt = zeilen.filter((z) => z.stand === 'gefuellt').length;
    const brief = zeilen.filter((z) => z.stand === 'brief' || z.stand === 'angefangen').length;
    const luecke = zeilen.filter((z) => z.stand === 'luecke').length;
    return {
      tag,
      kanaele: aktiv.length,
      gefuellt,
      brief,
      luecke,
      zeilen,
    };
  }

  function deckungNachMarke(deckung) {
    const gruppen = [];
    for (const m of MARKEN) {
      const eigene = (deckung.zeilen || []).filter((z) => z.kanal.marke === m.id);
      if (!eigene.length && m.id !== 'brand-a') continue;
      const plattformen = [];
      const codes = [...new Set(eigene.map((z) => z.kanal.plattform_code))];
      codes.sort((a, b) => (PLATTFORM[a] || a).localeCompare(PLATTFORM[b] || b, 'de'));
      for (const code of codes) {
        const teil = eigene.filter((z) => z.kanal.plattform_code === code);
        plattformen.push({
          code,
          name: PLATTFORM[code] || code,
          kanaele: teil.length,
          gefuellt: teil.filter((z) => z.stand === 'gefuellt').length,
          brief: teil.filter((z) => z.stand === 'brief' || z.stand === 'angefangen').length,
          luecke: teil.filter((z) => z.stand === 'luecke').length,
        });
      }
      gruppen.push({
        marke: m,
        kanaele: eigene.length,
        gefuellt: eigene.filter((z) => z.stand === 'gefuellt').length,
        brief: eigene.filter((z) => z.stand === 'brief' || z.stand === 'angefangen').length,
        luecke: eigene.filter((z) => z.stand === 'luecke').length,
        plattformen,
      });
    }
    return gruppen;
  }

  function fehlendeSlots(kanaele, beitraege, heute, optionen) {
    const opt = optionen || {};
    const tage = tageAb(heute, opt.tage || TAGE);
    const max = Math.max(1, Math.min(200, Number(opt.max) || MAX_BRIEFE));
    const fehlend = [];
    for (const tag of tage) {
      for (const kanal of (kanaele || []).filter((k) => k && k.aktiv !== false)) {
        if (slotStand(kanal, beitraege, tag) === 'luecke') {
          fehlend.push({ kanal, tag, geplant_fuer: slotIso(tag, SLOT_STUNDE) });
        }
      }
    }
    return { fehlend, anlegen: fehlend.slice(0, max), rest: Math.max(0, fehlend.length - max) };
  }

  function plattformBereitschaft(kanaele, zugangKanaele) {
    const zugang = zugangKanaele && typeof zugangKanaele === 'object' ? zugangKanaele : {};
    const nach = {};
    for (const k of kanaele || []) {
      if (!k || k.aktiv === false) continue;
      const code = k.plattform_code || 'unbekannt';
      if (!nach[code]) {
        nach[code] = {
          code,
          name: PLATTFORM[code] || code,
          kanaele: 0,
          schnittstelle: 0,
          manuell: 0,
          zugang: 0,
          fehlt: 0,
        };
      }
      const p = nach[code];
      p.kanaele += 1;
      if (k.veroeffentlichung === 'manual' || k.veroeffentlichung === 'official_api_limited') {
        p.manuell += 1;
      } else {
        p.schnittstelle += 1;
        const geheim = zugang[k.schluessel];
        if (geheim && typeof geheim === 'object' && Object.keys(geheim).length) p.zugang += 1;
        else p.fehlt += 1;
      }
    }
    return Object.values(nach).sort((a, b) => a.name.localeCompare(b.name, 'de'));
  }

  function naechsterLauf(jetzt, art) {
    const d = jetzt instanceof Date ? new Date(jetzt.getTime()) : new Date(jetzt || Date.now());
    if (art === 'dispatch') {
      d.setUTCMinutes(d.getUTCMinutes() + 15, 0, 0);
      return d.toISOString();
    }
    const next = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), 5, 0, 0));
    if (next <= d) next.setUTCDate(next.getUTCDate() + 1);
    return next.toISOString();
  }

  function laufBerichtSauber(bericht) {
    const b = bericht && typeof bericht === 'object' ? bericht : {};
    return {
      deckung_heute: b.deckung_heute || null,
      briefe_angelegt: Number(b.briefe_angelegt) || 0,
      briefe_offen: Number(b.briefe_offen) || 0,
      gesendet: Number(b.gesendet) || 0,
      uebersprungen: Number(b.uebersprungen) || 0,
      aufgaben: Number(b.aufgaben) || 0,
      fehler: Number(b.fehler) || 0,
      trocken: Number(b.trocken) || 0,
      warnungen: Array.isArray(b.warnungen) ? b.warnungen.map((w) => String(w).slice(0, 200)).slice(0, 40) : [],
      plattformen: Array.isArray(b.plattformen) ? b.plattformen : [],
      wartend_aus: Number(b.wartend_aus) || 0,
      zeitlimit_erreicht: b.zeitlimit_erreicht === true,
      laeuft: b.laeuft === true,
    };
  }

  return {
    SLOT_MARKE, TAGE, MAX_BRIEFE, SLOT_STUNDE, MARKEN, PLATTFORM,
    markeVon, spracheFuer, berlinTag, plusTage, tageAb, slotIso,
    istSlotBrief, hatInhalt, istFertigerBeitrag, darfSenden, formatFuer,
    briefText, briefZeile, slotStand, deckungFuerTag, deckungNachMarke,
    fehlendeSlots, plattformBereitschaft, naechsterLauf, laufBerichtSauber,
  };
});
