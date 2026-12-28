/* Closed-Loop: Überarbeitung, KPIs, Bot-Liste und Upload-Manifest.
   Browser, Node und Tests nutzen dieselbe Datei. Keine Zugangsdaten, keine Netzaufrufe.
   Es gibt keinen DB-Wert „ueberarbeitung“: /review setzt pipeline=entwurf und aenderung_notiz. */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.RevisionLogik = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const SLOT_MARKE = '[SLOT-BRIEF Cloud-Automatik]';
  const MARKEN = ['Alle', 'brand-a', 'brand-b', 'brand-c'];
  const MARKE_ALIAS = Object.assign(Object.create(null), {
    '': '',
    alle: '',
    all: '',
    'brand-a': 'brand-a',
    'brand-b': 'brand-b',
    'brand-c': 'brand-c',
  });
  const UPLOAD_MARKEN = ['brand-a', 'brand-b', 'brand-c'];
  const BEREICHE = ['ueberarbeitung', 'offen', 'freigegeben', 'geplant', 'alle'];
  const BUCKETS = ['social-media', 'posting-medien'];
  const BILD_MIME = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];
  const VIDEO_MIME = ['video/mp4', 'video/quicktime', 'video/webm'];
  const ERLAUBTE_MIME = BILD_MIME.concat(VIDEO_MIME);
  const ENDUNG_ZU_MIME = {
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.png': 'image/png',
    '.webp': 'image/webp',
    '.gif': 'image/gif',
    '.mp4': 'video/mp4',
    '.mov': 'video/quicktime',
    '.webm': 'video/webm',
  };
  const PLATTFORM_CODES = [
    'instagram', 'linkedin', 'substack', 'tiktok', 'youtube', 'bluesky', 'pinterest', 'mastodon',
    'tumblr', 'reddit', 'xing', 'hashnode', 'kick', 'podcast', 'snapchat', 'medium', 'twitch', 'x',
    'resend', 'facebook', 'threads', 'telegram', 'whatsapp_kanal', 'discord', 'google_business', 'beehiiv',
  ];
  const FORMATE = ['', 'Reel', 'Karussell', 'LinkedIn', 'Substack', 'Newsletter', 'TikTok', 'YouTube', 'X', 'Spotlight', 'Story'];
  const ZUSATZ_ERLAUBT = [
    'subreddit', 'board_id', 'publication_id', 'privacy',
    'snap_typ', 'snap_tags', 'snap_link', 'snap_sound',
    'trial_reel', 'trial_graduation_strategy', 'trial_params',
  ];
  const TRIAL_STRATEGIEN = ['MANUAL', 'SS_PERFORMANCE'];
  const VIDEO_FORMATE = ['Reel', 'TikTok', 'YouTube', 'Spotlight', 'Story'];
  const VIDEO_PLATTFORMEN = ['tiktok', 'youtube', 'snapchat'];
  const MAX_BILD_BYTES = 20 * 1024 * 1024;
  const MAX_VIDEO_BYTES = 150 * 1024 * 1024;
  const MAX_DIREKT_BYTES = 4 * 1024 * 1024;

  function text(v) {
    return String(v == null ? '' : v).trim();
  }

  function istSlotBriefLokal(beitrag) {
    const t = String((beitrag && beitrag.text) || '');
    const titel = String((beitrag && beitrag.titel) || '');
    return t.startsWith(SLOT_MARKE) || titel.startsWith('Slot-Brief ');
  }

  function slotPruefer(opt) {
    if (opt && typeof opt.istSlotBrief === 'function') return opt.istSlotBrief;
    const g = typeof globalThis !== 'undefined' ? globalThis : {};
    if (g.CloudAutomatikLogik && typeof g.CloudAutomatikLogik.istSlotBrief === 'function') {
      return g.CloudAutomatikLogik.istSlotBrief;
    }
    return istSlotBriefLokal;
  }

  function aliasWert(key) {
    if (!Object.prototype.hasOwnProperty.call(MARKE_ALIAS, key)) return null;
    const alias = MARKE_ALIAS[key];
    return typeof alias === 'string' ? alias : null;
  }

  function markeNorm(roh) {
    const k = text(roh);
    if (!k) return '';
    if (MARKEN.includes(k) && k !== 'Alle') return k;
    const alias = aliasWert(k.toLowerCase());
    return alias == null ? '' : alias;
  }

  function markeGueltig(roh) {
    const k = text(roh);
    if (!k) return true;
    if (k === 'Alle') return true;
    const low = k.toLowerCase();
    if (low === 'alle' || low === 'all') return Object.prototype.hasOwnProperty.call(MARKE_ALIAS, low);
    return markeNorm(k) !== '';
  }

  function uploadMarkeErlaubt(roh) {
    const k = text(roh).toLowerCase();
    if (!k) return false;
    if (UPLOAD_MARKEN.includes(k)) return true;
    const norm = markeNorm(roh);
    return norm === "brand-b" || norm === 'brand-c' || norm === 'brand-a';
  }

  function plattformFormatAnzeige(plattform, format) {
    const p = text(plattform);
    const f = text(format);
    if (!p) return f;
    if (!f) return p;
    if (p.toLowerCase() === f.toLowerCase()) return p;
    return p + ' · ' + f;
  }

  function pipelineVon(beitrag) {
    const stufe = beitrag && beitrag.pipeline;
    if (stufe === 'pruefung' || stufe === 'freigabe' || stufe === 'entwurf') return stufe;
    return 'entwurf';
  }

  function medienVon(beitrag) {
    return Array.isArray(beitrag && beitrag.medien) ? beitrag.medien.filter(Boolean) : [];
  }

  function mediumHatQuelle(medium) {
    if (!medium) return false;
    if (text(medium.pfad)) return true;
    return /^https:\/\//.test(String(medium.url || ''));
  }

  function istVideoMedium(medium) {
    if (!medium) return false;
    if (medium.art === 'video') return true;
    const quelle = String(medium.url || medium.pfad || medium.name || '').split('?')[0].toLowerCase();
    return /\.(mp4|mov|webm|m4v)$/.test(quelle);
  }

  function istBildMedium(medium) {
    if (!medium || istVideoMedium(medium)) return false;
    if (medium.art === 'bild') return true;
    const quelle = String(medium.url || medium.pfad || medium.name || '').split('?')[0].toLowerCase();
    return /\.(jpe?g|png|webp|gif)$/.test(quelle);
  }

  function formatVon(beitrag) {
    const b = beitrag || {};
    if (b.format) return String(b.format);
    const p = b.plattform_code;
    const medien = medienVon(b);
    if (p === 'snapchat') return medien.some(istVideoMedium) ? 'Spotlight' : 'Story';
    if (p === 'tiktok') return medien.some(istVideoMedium) ? 'TikTok' : (medien.some(istBildMedium) ? 'Karussell' : 'TikTok');
    if (p === 'youtube') return 'YouTube';
    if (p === 'linkedin') return 'LinkedIn';
    if (p === 'substack' || p === 'resend') return p === 'resend' ? 'Newsletter' : 'Substack';
    if (p === 'x') return 'X';
    if (p === 'instagram' && medien.some(istVideoMedium)) return 'Reel';
    if (p === 'instagram') return 'Karussell';
    return '';
  }

  function brauchtMedien(beitrag) {
    const format = formatVon(beitrag);
    if (VIDEO_FORMATE.includes(format) || format === 'Karussell') return true;
    const p = beitrag && beitrag.plattform_code;
    if (VIDEO_PLATTFORMEN.includes(p) || p === 'instagram') return true;
    return false;
  }

  function hatVideoQuelle(beitrag) {
    return medienVon(beitrag).some((m) => mediumHatQuelle(m) && (istVideoMedium(m) || /drive\.google\.com|docs\.google\.com/i.test(String(m.url || ''))));
  }

  function hatBildQuelle(beitrag) {
    return medienVon(beitrag).some((m) => mediumHatQuelle(m) && istBildMedium(m));
  }

  function medienBereit(beitrag) {
    if (!brauchtMedien(beitrag)) return true;
    const format = formatVon(beitrag);
    if (format === 'Karussell') return hatBildQuelle(beitrag);
    return hatVideoQuelle(beitrag) || hatBildQuelle(beitrag);
  }

  function medienFehlen(beitrag) {
    return brauchtMedien(beitrag) && !medienBereit(beitrag);
  }

  function istUeberarbeitung(beitrag, opts) {
    if (!beitrag) return false;
    if (slotPruefer(opts)(beitrag)) return false;
    if (beitrag.status !== 'entwurf') return false;
    if (beitrag.freigabe === 'freigegeben') return false;
    if (opts && opts.hatPipeline === false) {
      return text(beitrag.aenderung_notiz).length > 0;
    }
    if (pipelineVon(beitrag) !== 'entwurf') return false;
    return text(beitrag.aenderung_notiz).length > 0;
  }

  function istOffenReview(beitrag, opts) {
    if (!beitrag) return false;
    if (slotPruefer(opts)(beitrag)) return false;
    if (beitrag.status !== 'entwurf') return false;
    if (beitrag.freigabe !== 'offen') return false;
    if (!(opts && opts.hatPipeline === false)) {
      const stufe = pipelineVon(beitrag);
      if (stufe !== 'pruefung' && stufe !== 'freigabe') return false;
    }
    if (opts && opts.skripte) return medienFehlen(beitrag);
    if (opts && opts.auchOhneMedien) return true;
    return medienBereit(beitrag);
  }

  function istFreigegeben(beitrag) {
    if (!beitrag) return false;
    if (beitrag.status === 'veroeffentlicht') return false;
    if (beitrag.freigabe === 'freigegeben') return true;
    return ['freigegeben', 'in_arbeit', 'manuell'].includes(beitrag.status);
  }

  function istGeplant(beitrag) {
    if (!beitrag) return false;
    if (!['freigegeben', 'in_arbeit', 'manuell'].includes(beitrag.status)) return false;
    return text(beitrag.geplant_fuer).length > 0;
  }

  function leereKpis() {
    return { offen: 0, freigegeben: 0, ueberarbeitung: 0, geplant: 0, veroeffentlicht: 0 };
  }

  function kpisFuer(liste, opts) {
    const k = leereKpis();
    for (const b of liste) {
      if (istOffenReview(b, Object.assign({}, opts || {}, { auchOhneMedien: true }))) k.offen += 1;
      if (istFreigegeben(b)) k.freigegeben += 1;
      if (istUeberarbeitung(b, opts)) k.ueberarbeitung += 1;
      if (istGeplant(b)) k.geplant += 1;
      if (b && b.status === 'veroeffentlicht') k.veroeffentlicht += 1;
    }
    return k;
  }

  function brandKpis(beitraege, opts) {
    const liste = beitraegeSicher(beitraege);
    const out = { Alle: kpisFuer(liste, opts) };
    for (const marke of MARKEN) {
      if (marke === 'Alle') continue;
      out[marke] = kpisFuer(liste.filter((b) => b && b.marke === marke), opts);
    }
    return out;
  }

  function beitraegeSicher(beitraege) {
    return Array.isArray(beitraege) ? beitraege.filter(Boolean) : [];
  }

  function kanalFuer(beitrag, kanaele) {
    const liste = Array.isArray(kanaele) ? kanaele : [];
    if (!beitrag) return null;
    return liste.find((k) => k && String(k.id) === String(beitrag.kanal_id)) || null;
  }

  function geplantRang(beitrag) {
    if (!beitrag || beitrag.geplant_fuer == null || beitrag.geplant_fuer === '') return Number.POSITIVE_INFINITY;
    const t = new Date(beitrag.geplant_fuer).getTime();
    return Number.isNaN(t) ? Number.POSITIVE_INFINITY : t;
  }

  function passtBereich(beitrag, bereich, opts) {
    if (bereich === 'alle') return !slotPruefer(opts)(beitrag);
    if (bereich === 'offen') return istOffenReview(beitrag, Object.assign({}, opts, { auchOhneMedien: true }));
    if (bereich === 'freigegeben') return istFreigegeben(beitrag);
    if (bereich === 'geplant') return istGeplant(beitrag);
    return istUeberarbeitung(beitrag, opts);
  }

  function eintragVon(beitrag, kanal) {
    const b = beitrag || {};
    const k = kanal || {};
    const zusatz = b.zusatz && typeof b.zusatz === 'object' ? b.zusatz : {};
    return {
      id: b.id == null ? null : b.id,
      marke: b.marke || '',
      kanal_schluessel: k.schluessel || '',
      handle: k.handle || '',
      plattform_code: b.plattform_code || k.plattform_code || '',
      format: b.format || formatVon(b),
      sprache: b.sprache || '',
      titel: b.titel || '',
      text: b.text || '',
      geplant_fuer: b.geplant_fuer || '',
      status: b.status || '',
      freigabe: b.freigabe || '',
      pipeline: pipelineVon(b),
      aenderung_notiz: b.aenderung_notiz == null ? '' : String(b.aenderung_notiz),
      qc_notiz: b.qc_notiz == null ? '' : String(b.qc_notiz),
      medien: medienVon(b),
      extern_key: zusatz.extern_key ? String(zusatz.extern_key) : '',
    };
  }

  function revisionListe(beitraege, kanaele, filter) {
    const f = filter || {};
    const bereichRoh = text(f.bereich || 'ueberarbeitung').toLowerCase();
    const bereich = BEREICHE.includes(bereichRoh) ? bereichRoh : 'ueberarbeitung';
    const marke = markeNorm(f.marke);
    const opts = f.opts || f;
    return beitraegeSicher(beitraege)
      .filter((b) => passtBereich(b, bereich, opts))
      .filter((b) => !marke || b.marke === marke)
      .slice()
      .sort((a, b) => {
        const d = geplantRang(a) - geplantRang(b);
        if (d) return d;
        return (Number(a.id) || 0) - (Number(b.id) || 0);
      })
      .map((b) => eintragVon(b, kanalFuer(b, kanaele)));
  }

  function endungVon(name) {
    const n = text(name).toLowerCase();
    const i = n.lastIndexOf('.');
    return i >= 0 ? n.slice(i) : '';
  }

  function mimeAusName(name, angegeben) {
    const mime = text(angegeben).toLowerCase();
    if (mime) return mime;
    return ENDUNG_ZU_MIME[endungVon(name)] || '';
  }

  function pfadUnsicher(pfad) {
    const p = String(pfad || '');
    if (!p) return 'Dateipfad fehlt';
    if (p.includes('\0')) return 'Dateipfad enthält ungültige Zeichen';
    if (p.includes('..')) return 'Dateipfad darf kein .. enthalten';
    if (p.startsWith('/') || /^[A-Za-z]:[\\/]/.test(p)) return 'Dateipfad muss relativ zum Manifest sein';
    if (p.includes('\\')) return 'Dateipfad darf keinen Backslash enthalten';
    return '';
  }

  function zusatzPruefen(roh, fehler, prefix) {
    if (roh == null || roh === '') return {};
    if (typeof roh !== 'object' || Array.isArray(roh)) {
      fehler.push(prefix + 'zusatz muss ein Objekt sein');
      return {};
    }
    const out = {};
    const keys = Object.keys(roh);
    if (keys.length > 16) fehler.push(prefix + 'zu viele Zusatzfelder');
    for (const k of keys) {
      if (k === 'extern_key') {
        const v = text(roh[k]);
        if (!v) continue;
        if (v.length > 120) fehler.push(prefix + 'extern_key ist zu lang');
        out.extern_key = v;
        continue;
      }
      if (!ZUSATZ_ERLAUBT.includes(k)) {
        fehler.push(prefix + 'unbekanntes Zusatzfeld ' + k);
        continue;
      }
      if (k === 'trial_reel') {
        if (typeof roh[k] !== 'boolean') {
          fehler.push(prefix + 'trial_reel muss wahr oder falsch sein');
          continue;
        }
        out.trial_reel = roh[k];
        continue;
      }
      if (k === 'trial_params') {
        const p = roh[k];
        if (!p || typeof p !== 'object' || Array.isArray(p)) {
          fehler.push(prefix + 'trial_params muss ein Objekt sein');
          continue;
        }
        const extra = Object.keys(p).filter((name) => name !== 'graduation_strategy');
        if (extra.length) {
          fehler.push(prefix + 'trial_params kennt nur graduation_strategy');
          continue;
        }
        const strategy = p.graduation_strategy == null || p.graduation_strategy === ''
          ? ''
          : String(p.graduation_strategy).trim().toUpperCase();
        if (strategy && !TRIAL_STRATEGIEN.includes(strategy)) {
          fehler.push(prefix + 'graduation_strategy nur MANUAL oder SS_PERFORMANCE');
          continue;
        }
        out.trial_params = strategy ? { graduation_strategy: strategy } : {};
        continue;
      }
      if (typeof roh[k] !== 'string') {
        fehler.push(prefix + 'Zusatzfeld ' + k + ' muss Text sein');
        continue;
      }
      if (k === 'trial_graduation_strategy') {
        const strategy = String(roh[k] || '').trim().toUpperCase();
        if (strategy && !TRIAL_STRATEGIEN.includes(strategy)) {
          fehler.push(prefix + 'graduation_strategy nur MANUAL oder SS_PERFORMANCE');
          continue;
        }
        out[k] = strategy;
        continue;
      }
      out[k] = roh[k];
    }
    return out;
  }

  function manifestPruefen(manifest) {
    const fehler = [];
    if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) {
      return { ok: false, fehler: ['Manifest muss ein Objekt sein'], manifest: null };
    }
    const version = manifest.version == null ? 1 : Number(manifest.version);
    if (!Number.isFinite(version) || version < 1) fehler.push('version muss eine Zahl ab 1 sein');
    const markeRoh = manifest.marke == null ? '' : manifest.marke;
    const marke = markeNorm(markeRoh);
    if (text(markeRoh) && !marke) fehler.push('Marke im Manifest ist unbekannt');
    const apiUrl = text(manifest.apiUrl) || '';
    if (apiUrl && !/^https:\/\//.test(apiUrl)) fehler.push('apiUrl muss mit https:// beginnen');
    let bucket = text(manifest.bucket) || 'social-media';
    if (!BUCKETS.includes(bucket)) fehler.push('bucket ist social-media oder posting-medien');
    const rohListe = Array.isArray(manifest.beitraege) ? manifest.beitraege : null;
    if (!rohListe) fehler.push('beitraege muss eine Liste sein');
    const beitraege = [];
    const gesehen = new Set();
    for (let i = 0; i < (rohListe || []).length; i++) {
      const roh = rohListe[i] || {};
      const prefix = 'Beitrag ' + (i + 1) + ': ';
      if (!roh || typeof roh !== 'object' || Array.isArray(roh)) {
        fehler.push(prefix + 'muss ein Objekt sein');
        continue;
      }
      const key = text(roh.externKey || roh.extern_key || roh.key);
      if (!key) fehler.push(prefix + 'key oder externKey fehlt');
      else if (gesehen.has(key)) fehler.push(prefix + 'key ' + key + ' ist doppelt');
      else gesehen.add(key);
      const itemMarke = markeNorm(roh.marke || markeRoh);
      if ((roh.marke || markeRoh) && !itemMarke) fehler.push(prefix + 'Marke ist unbekannt');
      const plattform = text(roh.plattform_code || roh.plattform).toLowerCase();
      if (!plattform) fehler.push(prefix + 'plattform_code fehlt');
      else if (!PLATTFORM_CODES.includes(plattform)) fehler.push(prefix + 'plattform_code ist unbekannt');
      const format = roh.format == null ? '' : String(roh.format);
      if (format && !FORMATE.includes(format)) fehler.push(prefix + 'format ist unbekannt');
      let sprache = text(roh.sprache);
      if (sprache && sprache !== 'de' && sprache !== 'en') fehler.push(prefix + 'sprache ist de oder en');
      if (!sprache) sprache = itemMarke === 'brand-c' ? 'en' : (itemMarke ? 'de' : '');
      const titel = roh.titel == null ? '' : String(roh.titel);
      if (titel.length > 300) fehler.push(prefix + 'titel ist länger als 300 Zeichen');
      const body = roh.text == null ? '' : String(roh.text);
      if (!text(body) && !(Array.isArray(roh.dateien) && roh.dateien.length)) {
        fehler.push(prefix + 'text oder dateien fehlen');
      }
      if (body.length > 10000) fehler.push(prefix + 'text ist länger als 10000 Zeichen');
      const geplant = roh.geplant_fuer == null ? '' : String(roh.geplant_fuer);
      if (geplant && Number.isNaN(new Date(geplant).getTime())) fehler.push(prefix + 'geplant_fuer ist kein gültiges Datum');
      const kanalSchluessel = text(roh.kanalSchluessel || roh.kanal_schluessel);
      const postId = roh.postId == null && roh.post_id == null ? null : Number(roh.postId || roh.post_id);
      if (postId != null && (!Number.isFinite(postId) || postId <= 0)) fehler.push(prefix + 'postId ist ungültig');
      const zusatz = zusatzPruefen(roh.zusatz, fehler, prefix);
      if (key && !zusatz.extern_key) zusatz.extern_key = key;
      const dateienRoh = Array.isArray(roh.dateien) ? roh.dateien : [];
      if (roh.dateien != null && !Array.isArray(roh.dateien)) fehler.push(prefix + 'dateien muss eine Liste sein');
      if (dateienRoh.length > 10) fehler.push(prefix + 'höchstens 10 Dateien');
      const dateien = [];
      for (let d = 0; d < dateienRoh.length; d++) {
        const datei = dateienRoh[d] || {};
        const dp = prefix + 'Datei ' + (d + 1) + ': ';
        const pfad = text(datei.pfad || datei.path);
        const unsicher = pfadUnsicher(pfad);
        if (unsicher) fehler.push(dp + unsicher);
        const name = text(datei.name) || (pfad.split('/').pop() || '');
        const mime = mimeAusName(name || pfad, datei.mimeType || datei.mime);
        if (!mime) fehler.push(dp + 'MIME-Typ fehlt');
        else if (!ERLAUBTE_MIME.includes(mime)) fehler.push(dp + 'MIME-Typ nicht erlaubt');
        const endung = endungVon(name || pfad);
        if (endung && ENDUNG_ZU_MIME[endung] && mime && ENDUNG_ZU_MIME[endung] !== mime) {
          fehler.push(dp + 'Dateiendung passt nicht zum MIME-Typ');
        }
        dateien.push({ pfad, mimeType: mime, name: name || pfad });
      }
      beitraege.push({
        key,
        externKey: key,
        postId: postId,
        kanalSchluessel,
        marke: itemMarke,
        plattform_code: plattform,
        format,
        sprache,
        titel,
        text: body,
        geplant_fuer: geplant,
        zusatz,
        dateien,
      });
    }
    if (fehler.length) return { ok: false, fehler, manifest: null };
    return {
      ok: true,
      fehler: [],
      manifest: {
        version,
        marke,
        apiUrl,
        bucket,
        beitraege,
      },
    };
  }

  function kpiFuerMarke(kpis, marke) {
    const alle = kpis || {};
    const id = markeNorm(marke);
    if (!id) return alle.Alle || leereKpis();
    return alle[id] || leereKpis();
  }

  return {
    SLOT_MARKE, MARKEN, UPLOAD_MARKEN, BEREICHE, BUCKETS, ERLAUBTE_MIME, BILD_MIME, VIDEO_MIME,
    ENDUNG_ZU_MIME, PLATTFORM_CODES, FORMATE, ZUSATZ_ERLAUBT,
    MAX_BILD_BYTES, MAX_VIDEO_BYTES, MAX_DIREKT_BYTES,
    markeNorm, markeGueltig, uploadMarkeErlaubt, plattformFormatAnzeige, pipelineVon, istSlotBriefLokal,
    medienBereit, medienFehlen, formatVon,
    istUeberarbeitung, istOffenReview, istFreigegeben, istGeplant,
    brandKpis, revisionListe, manifestPruefen, kpiFuerMarke, eintragVon,
  };
});
