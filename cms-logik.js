/* Gemeinsame CMS-Regeln für /content. Die Freigabe bleibt die aus Migration 0023:
   nichts geht raus, bevor ein Gründer freigibt. Pipeline, Format, Sprache und Repost
   sind Zusatzfelder (Migration 0027) und ändern den Publisher nicht.
   Main und Masse (Migration 0030) bleiben getrennt. */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.CmsLogik = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const MARKEN = [
    { id: 'brand-a', label: 'Brand A', sprache: 'de', spracheLabel: 'Deutsch' },
    { id: 'brand-b', label: 'Brand B', sprache: 'de', spracheLabel: 'Deutsch' },
    { id: 'brand-c', label: 'Brand C', sprache: 'en', spracheLabel: 'English' },
  ];
  const FORMATE = ['Reel', 'Karussell', 'LinkedIn', 'Substack', 'Newsletter', 'TikTok', 'YouTube', 'X', 'Spotlight', 'Story'];
  const PIPELINE = {
    entwurf: 'Entwurf',
    pruefung: 'Prüfung',
    freigabe: 'Zur Freigabe',
    geplant: 'Freigegeben',
    veroeffentlicht: 'Veröffentlicht',
    abgelehnt: 'Abgelehnt',
    fehlgeschlagen: 'Fehlgeschlagen',
  };
  const ANSICHTEN = [
    ['cloud', 'Cloud-Automatik'],
    ['freigabe', 'Freigabe'],
    ['ueberarbeitung', 'Überarbeitung'],
    ['kalender', 'Kalender'],
    ['pipeline', 'Pipeline'],
    ['snapchat', 'Snapchat'],
    ['kanaele', 'Kanäle'],
    ['aufgaben', 'Aufgaben'],
    ['planer', 'Mac-Planer (Fallback)'],
  ];
  const PLATTFORM = {
    instagram: 'Instagram', linkedin: 'LinkedIn', substack: 'Substack', tiktok: 'TikTok',
    youtube: 'YouTube', bluesky: 'Bluesky', pinterest: 'Pinterest', mastodon: 'Mastodon',
    tumblr: 'Tumblr', reddit: 'Reddit', xing: 'Xing', hashnode: 'Hashnode', kick: 'Kick',
    podcast: 'Podcast', snapchat: 'Snapchat', medium: 'Medium', twitch: 'Twitch', x: 'X',
    resend: 'Resend-Newsletter',
  };
  const KONTO_ART = { main: 'Main', masse: 'Masse', sonst: 'Weitere' };
  const MAIN_HANDLES = ['brand-a', 'brand-b', 'brand-c'];
  const MASSE_HANDLES = ['brand-a-clips', 'brand-b-de', 'brand-b-world'];
  const SNAP_HAUPT = 'brand-b|snapchat|brand-b';
  const SNAP_STADT = [];
  const PLATTFORM_CODES = [
    'instagram', 'linkedin', 'substack', 'tiktok', 'youtube', 'bluesky', 'pinterest', 'mastodon',
    'tumblr', 'reddit', 'xing', 'hashnode', 'kick', 'podcast', 'snapchat', 'medium', 'twitch', 'x',
    'resend',
  ];

  function escapeHtml(s) {
    return (s == null ? '' : String(s)).replace(/[&<>"']/g, (c) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
    }[c]));
  }

  function markeVon(id) {
    return MARKEN.find((m) => m.id === id) || { id: id || '', label: id || '', sprache: 'de', spracheLabel: 'Deutsch' };
  }

  function markeLabel(id) {
    return markeVon(id).label;
  }

  function spracheFuer(marke, gespeichert) {
    if (gespeichert === 'en' || gespeichert === 'de') return gespeichert;
    return markeVon(marke).sprache;
  }

  function spracheLabel(code) {
    return code === 'en' ? 'English' : 'Deutsch';
  }

  function normHandle(handle) {
    return String(handle || '').trim().toLowerCase();
  }

  function kontoArtVon(kanal) {
    if (!kanal) return 'sonst';
    if (kanal.konto_art === 'main' || kanal.konto_art === 'masse' || kanal.konto_art === 'sonst') return kanal.konto_art;
    const h = normHandle(kanal.handle);
    if (kanal.plattform_code === 'snapchat' && h === 'brand-b') return 'main';
    if (MAIN_HANDLES.includes(h)) return 'main';
    if (MASSE_HANDLES.includes(h)) return 'masse';
    return 'sonst';
  }

  function kontoArtLabel(art) {
    return KONTO_ART[art] || KONTO_ART.sonst;
  }

  function mischenVerboten(kanaele) {
    const arten = [...new Set((kanaele || []).map(kontoArtVon))];
    return arten.includes('main') && arten.includes('masse');
  }

  function formatAus(plattform, medien, gespeichert) {
    if (gespeichert && FORMATE.includes(gespeichert)) return gespeichert;
    const liste = Array.isArray(medien) ? medien : [];
    const bilder = liste.filter((m) => istBildMedium(m, m && m.url)).length;
    const videos = liste.filter((m) => m && m.art === 'video').length;
    if (plattform === 'snapchat') return videos ? 'Spotlight' : 'Story';
    if (plattform === 'tiktok') return 'TikTok';
    if (plattform === 'youtube') return 'YouTube';
    if (plattform === 'linkedin') return 'LinkedIn';
    if (plattform === 'substack') return 'Substack';
    if (plattform === 'x') return 'X';
    if (plattform === 'instagram' && videos) return 'Reel';
    if (plattform === 'instagram' && bilder > 1) return 'Karussell';
    if (plattform === 'instagram') return videos ? 'Reel' : 'Karussell';
    return PLATTFORM[plattform] || plattform || '';
  }

  function pipelineVon(beitrag) {
    if (!beitrag) return 'entwurf';
    if (beitrag.status === 'veroeffentlicht') return 'veroeffentlicht';
    if (beitrag.status === 'abgelehnt') return 'abgelehnt';
    if (beitrag.status === 'fehlgeschlagen') return 'fehlgeschlagen';
    if (['freigegeben', 'in_arbeit', 'manuell'].includes(beitrag.status)) return 'geplant';
    const stufe = beitrag.pipeline;
    if (stufe === 'pruefung' || stufe === 'freigabe' || stufe === 'entwurf') return stufe;
    return 'entwurf';
  }

  function pipelineLabel(beitrag) {
    return PIPELINE[pipelineVon(beitrag)] || pipelineVon(beitrag);
  }

  function inFreigabe(beitrag, hatPipeline) {
    if (!beitrag || beitrag.status !== 'entwurf') return false;
    if (!hatPipeline) return true;
    return pipelineVon(beitrag) === 'freigabe' || pipelineVon(beitrag) === 'entwurf';
  }

  function kanalStand(kanal) {
    if (!kanal) return { schluessel: 'fehlt', label: 'fehlt' };
    if (kanal.aktiv === false) return { schluessel: 'inaktiv', label: 'nicht aktiv' };
    if (!kanal.bestaetigt) return { schluessel: 'unbestaetigt', label: 'noch nicht bestätigt' };
    if (kanal.veroeffentlichung === 'manual') return { schluessel: 'manuell', label: 'von Hand' };
    if (kanal.veroeffentlichung === 'official_api_limited') return { schluessel: 'begrenzt', label: 'eingeschränkt' };
    if (kanal.anschluss === 'bereit' && kanal.automatisch) return { schluessel: 'bereit', label: 'Schnittstelle bereit' };
    if (kanal.veroeffentlichung === 'official_api') return { schluessel: 'aus', label: 'Schnittstelle, Anschluss aus' };
    return { schluessel: 'aus', label: 'Aus' };
  }

  function medienInfo(medien) {
    const liste = Array.isArray(medien) ? medien : [];
    const videos = liste.filter((m) => m && m.art === 'video');
    const bilder = liste.filter((m) => istBildMedium(m, m && m.url));
    const links = liste.filter((m) => m && m.art === 'link' && !istBildMedium(m, m.url));
    const namen = videos.map((m) => m.name || m.pfad || 'Video').filter(Boolean);
    return {
      videos: videos.length,
      bilder: bilder.length,
      links: links.length,
      hatVideo: videos.length > 0,
      text: videos.length
        ? (videos.length === 1 ? 'Video: ' + namen[0] : videos.length + ' Videos: ' + namen.join(', '))
        : (bilder.length ? bilder.length + (bilder.length === 1 ? ' Bild' : ' Bilder') : (links.length ? 'Link' : 'keine Medien')),
    };
  }

  function snapTypVon(beitrag) {
    const z = (beitrag && beitrag.zusatz) || {};
    if (z.snap_typ === 'story' || z.snap_typ === 'spotlight') return z.snap_typ;
    const fmt = formatAus(beitrag && beitrag.plattform_code, beitrag && beitrag.medien, beitrag && beitrag.format);
    return fmt === 'Story' ? 'story' : 'spotlight';
  }

  function snapExportText(beitrag, kanal) {
    const z = (beitrag && beitrag.zusatz) || {};
    const typ = snapTypVon(beitrag);
    const handle = (kanal && kanal.handle) || 'brand-b';
    const zeilen = [
      typ === 'story' ? 'Public Story · @' + handle : 'Spotlight · @' + handle,
      'Konto: ' + ((kanal && kanal.schluessel) || SNAP_HAUPT),
      'Typ: ' + (typ === 'story' ? 'Story' : 'Spotlight'),
    ];
    if (beitrag && beitrag.titel) zeilen.push('Titel: ' + String(beitrag.titel).trim());
    if (beitrag && beitrag.text) zeilen.push('', String(beitrag.text).trim());
    if (z.snap_tags) zeilen.push('Tags: ' + z.snap_tags);
    if (z.snap_link) zeilen.push('Link: ' + z.snap_link);
    if (z.snap_sound) zeilen.push('Sound: ' + z.snap_sound);
    const info = medienInfo(beitrag && beitrag.medien);
    if (info.hatVideo || info.bilder) zeilen.push('Medien: ' + info.text);
    zeilen.push('');
    if (typ === 'story') {
      zeilen.push('iPhone: Snapchat öffnen, Story aufnehmen oder Clip wählen, als öffentliche Story teilen.');
    } else {
      zeilen.push('Desktop: https://profile.snapchat.com öffnen, Spotlight hochladen, Text einfügen.');
    }
    return zeilen.join('\n');
  }

  function snapZielUrl(typ) {
    return typ === 'story' ? 'https://www.snapchat.com' : 'https://profile.snapchat.com';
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

  function snapZusatzAus(eingabe) {
    const e = eingabe || {};
    const typ = e.snap_typ === 'story' ? 'story' : (e.snap_typ === 'spotlight' ? 'spotlight' : '');
    const zusatz = {};
    if (typ) zusatz.snap_typ = typ;
    if (e.snap_tags) zusatz.snap_tags = String(e.snap_tags).trim().slice(0, 240);
    if (e.snap_link) zusatz.snap_link = String(e.snap_link).trim().slice(0, 300);
    if (e.snap_sound) zusatz.snap_sound = String(e.snap_sound).trim().slice(0, 120);
    return zusatz;
  }

  function passtBeitrag(beitrag, kanal, filter) {
    const f = filter || {};
    if (f.marke && beitrag.marke !== f.marke) return false;
    if (f.plattform && beitrag.plattform_code !== f.plattform) return false;
    if (f.kanal && String(beitrag.kanal_id) !== String(f.kanal)) return false;
    if (f.konto_art) {
      const art = (beitrag && beitrag.konto_art) || kontoArtVon(kanal);
      if (art !== f.konto_art) return false;
    }
    if (f.format) {
      const fmt = formatAus(beitrag.plattform_code, beitrag.medien, beitrag.format);
      if (fmt !== f.format) return false;
    }
    if (f.status) {
      if (f.status === 'freigabe') {
        if (!(beitrag.status === 'entwurf' || beitrag.status === 'abgelehnt')) return false;
      } else if (f.status === 'pipeline') {
        if (pipelineVon(beitrag) !== f.pipeline) return false;
      } else if (beitrag.status !== f.status && pipelineVon(beitrag) !== f.status) return false;
    }
    if (f.pipeline && pipelineVon(beitrag) !== f.pipeline) return false;
    if (f.q) {
      const text = `${beitrag.titel || ''} ${beitrag.text || ''} ${beitrag.marke || ''} ${kanal ? kanal.handle : ''} ${kanal ? kanal.plattform : ''} ${kontoArtLabel(kontoArtVon(kanal))}`.toLowerCase();
      if (!f.q.toLowerCase().split(/\s+/).every((w) => text.includes(w))) return false;
    }
    return true;
  }

  function passtKanal(kanal, filter) {
    const f = filter || {};
    if (f.marke && kanal.marke !== f.marke) return false;
    if (f.plattform && kanal.plattform_code !== f.plattform) return false;
    if (f.konto_art && kontoArtVon(kanal) !== f.konto_art) return false;
    if (f.stand) {
      if (kanalStand(kanal).schluessel !== f.stand) return false;
    }
    if (f.q) {
      const text = `${kanal.handle} ${kanal.plattform} ${kanal.marke} ${kanal.url} ${kontoArtLabel(kontoArtVon(kanal))}`.toLowerCase();
      if (!f.q.toLowerCase().split(/\s+/).every((w) => text.includes(w))) return false;
    }
    return true;
  }

  function gruppiereKanaele(kanaele) {
    const marken = [];
    for (const m of MARKEN) {
      const eigene = (kanaele || []).filter((k) => k.marke === m.id);
      if (!eigene.length && m.id !== 'brand-a') continue;
      const plattformen = [];
      const codes = [...new Set(eigene.map((k) => k.plattform_code))];
      codes.sort((a, b) => (PLATTFORM[a] || a).localeCompare(PLATTFORM[b] || b, 'de'));
      for (const code of codes) {
        plattformen.push({
          code,
          name: PLATTFORM[code] || code,
          kanaele: eigene.filter((k) => k.plattform_code === code),
        });
      }
      marken.push({ marke: m, kanaele: eigene, plattformen });
    }
    return marken;
  }

  function plusTage(iso, tage) {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    d.setUTCDate(d.getUTCDate() + Number(tage || 0));
    return d.toISOString();
  }

  function cmsFelder(beitrag) {
    return {
      pipeline: beitrag && beitrag.pipeline,
      format: beitrag && beitrag.format,
      sprache: beitrag && beitrag.sprache,
      qc_notiz: beitrag && beitrag.qc_notiz,
      aenderung_notiz: beitrag && beitrag.aenderung_notiz,
      gruppe: beitrag && beitrag.gruppe,
      repost_von: beitrag && beitrag.repost_von,
      repost_nach_tagen: beitrag && beitrag.repost_nach_tagen,
      konto_art: beitrag && beitrag.konto_art,
      exportiert_am: beitrag && beitrag.exportiert_am,
    };
  }

  function fehlendeCmsSpalte(fehler) {
    const t = `${(fehler && fehler.code) || ''} ${(fehler && fehler.message) || fehler || ''}`;
    return /42703|PGRST204|pipeline|qc_notiz|aenderung_notiz|repost_von/.test(t);
  }

  function fehlendeMasseSpalte(fehler) {
    const t = `${(fehler && fehler.code) || ''} ${(fehler && fehler.message) || fehler || ''}`;
    return /konto_art|exportiert_am/.test(t);
  }

  function plattformCodesErlaubt(sql) {
    const t = String(sql || '');
    return PLATTFORM_CODES.every((c) => t.includes("'" + c + "'"));
  }

  function httpsUrl(s) {
    const t = String(s || '').trim();
    if (/^https:\/\//i.test(t)) return t;
    if (t.startsWith('/') && !t.startsWith('//') && !t.includes('..')) return t;
    if (/^blob:/i.test(t)) return t;
    return '';
  }

  function driveDateiId(url) {
    const t = String(url || '');
    let m = t.match(/drive\.google\.com\/file\/d\/([a-zA-Z0-9_-]+)/i)
      || t.match(/docs\.google\.com\/(?:file\/d\/|open\?id=)([a-zA-Z0-9_-]+)/i);
    if (m) return m[1];
    if (/drive\.google\.com|docs\.google\.com/i.test(t)) {
      m = t.match(/[?&]id=([a-zA-Z0-9_-]+)/i);
      if (m) return m[1];
    }
    return '';
  }

  function driveVorschauUrl(url) {
    const id = driveDateiId(url);
    return id ? 'https://drive.google.com/file/d/' + id + '/preview' : '';
  }

  function quelleVon(medium, urlVon) {
    if (!medium) return '';
    if (typeof urlVon === 'function') {
      const fertig = urlVon(medium);
      if (fertig) return String(fertig);
    }
    return httpsUrl(medium.url);
  }

  function dateinameVon(medium) {
    if (!medium) return '';
    if (medium.name) return String(medium.name);
    if (medium.pfad) return String(medium.pfad);
    return String(medium.url || '');
  }

  function endungTrifft(wert, muster) {
    return muster.test(String(wert || '').split('?')[0].split('#')[0].toLowerCase());
  }

  function istVideoMedium(medium, url) {
    if (!medium) return false;
    if (medium.art === 'video') return true;
    return endungTrifft(url || medium.url || medium.name || medium.pfad, /\.(mp4|mov|webm|m4v)$/);
  }

  function istBildMedium(medium, url) {
    if (!medium) return false;
    if (medium.art === 'bild') return true;
    const quelle = url || medium.url || medium.name || medium.pfad || '';
    if (endungTrifft(quelle, /\.(jpe?g|png|webp|gif)$/)) return true;
    return /\/storage\/v1\/object\/public\//.test(String(quelle))
      || /\.public\.blob\.vercel-storage\.com\//i.test(String(quelle));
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

  function medienVorschau(medien, urlVon) {
    const liste = Array.isArray(medien) ? medien.filter(Boolean) : [];
    if (!liste.length) return { typ: 'leer', hinweis: 'Kein Video oder Bild hinterlegt' };

    for (const m of liste) {
      const url = quelleVon(m, urlVon) || httpsUrl(m.url);
      const vorschau = driveVorschauUrl(url || m.url || '');
      if (vorschau) return { typ: 'drive', url: url || m.url, vorschau, name: dateinameVon(m) };
    }

    const videos = [];
    const bilder = [];
    const pfade = [];
    for (const m of liste) {
      const url = quelleVon(m, urlVon);
      if (istVideoMedium(m, url)) {
        if (url) videos.push({ url, name: dateinameVon(m) });
        else pfade.push(dateinameVon(m));
      } else if (istBildMedium(m, url)) {
        if (url) bilder.push({ url, name: dateinameVon(m) });
        else pfade.push(dateinameVon(m));
      } else if (!url && (m.pfad || m.name) && m.art !== 'link') {
        pfade.push(dateinameVon(m));
      }
    }
    if (videos.length) return { typ: 'video', url: videos[0].url, name: videos[0].name };
    if (bilder.length > 1) return { typ: 'karussell', slides: bilder, index: 0 };
    if (bilder.length === 1) return { typ: 'bild', url: bilder[0].url, name: bilder[0].name };
    if (pfade.length) {
      return {
        typ: 'pfad',
        hinweis: 'Kein Video oder Bild hinterlegt. ' + pfade[0],
        pfad: pfade[0],
        pfade,
      };
    }
    return { typ: 'leer', hinweis: 'Kein Video oder Bild hinterlegt' };
  }

  function oeffnenLink(url) {
    if (!url) return '';
    return '<a class="cms-vorschau-link" href="' + escapeHtml(url) + '" target="_blank" rel="noopener">Im neuen Tab öffnen</a>';
  }

  function vorschauHtml(plan) {
    const p = plan || { typ: 'leer', hinweis: 'Kein Video oder Bild hinterlegt' };
    if (p.typ === 'video' && p.url) {
      return '<div class="cms-vorschau cms-vorschau-video">'
        + '<video controls playsinline preload="metadata" src="' + escapeHtml(p.url) + '"></video>'
        + oeffnenLink(p.url) + '</div>';
    }
    if (p.typ === 'drive' && p.vorschau) {
      return '<div class="cms-vorschau cms-vorschau-drive">'
        + '<iframe src="' + escapeHtml(p.vorschau) + '" title="Vorschau" allow="autoplay" loading="lazy" referrerpolicy="no-referrer"></iframe>'
        + oeffnenLink(p.url || p.vorschau) + '</div>';
    }
    if (p.typ === 'bild' && p.url) {
      return '<div class="cms-vorschau cms-vorschau-bild">'
        + '<a href="' + escapeHtml(p.url) + '" target="_blank" rel="noopener"><img src="' + escapeHtml(p.url) + '" alt="' + escapeHtml(p.name || 'Bild') + '"></a>'
        + oeffnenLink(p.url) + '</div>';
    }
    if (p.typ === 'karussell' && Array.isArray(p.slides) && p.slides.length) {
      const n = p.slides.length;
      const i = Math.max(0, Math.min(n - 1, Number(p.index) || 0));
      const slide = p.slides[i] || {};
      const punkte = p.slides.map((s, k) => '<button type="button" class="cms-punkt' + (k === i ? ' on' : '') + '" data-slide-zu="' + k + '" aria-label="Bild ' + (k + 1) + '"></button>').join('');
      const thumbs = p.slides.map((s, k) => '<button type="button" class="cms-mini' + (k === i ? ' on' : '') + '" data-slide-zu="' + k + '"><img src="' + escapeHtml(s.url) + '" alt=""></button>').join('');
      return '<div class="cms-vorschau cms-vorschau-karussell" data-slide-index="' + i + '">'
        + '<div class="cms-karussell-buehne">'
        + '<button type="button" class="tbtn mini still" data-slide="-1" aria-label="Vorheriges Bild">Zurück</button>'
        + '<a href="' + escapeHtml(slide.url) + '" target="_blank" rel="noopener"><img src="' + escapeHtml(slide.url) + '" alt="' + escapeHtml(slide.name || ('Bild ' + (i + 1))) + '"></a>'
        + '<button type="button" class="tbtn mini still" data-slide="1" aria-label="Nächstes Bild">Weiter</button>'
        + '</div>'
        + '<div class="cms-karussell-stand"><span>' + (i + 1) + ' / ' + n + '</span>' + oeffnenLink(slide.url) + '</div>'
        + '<div class="cms-punkte">' + punkte + '</div>'
        + '<div class="cms-thumbs">' + thumbs + '</div>'
        + '</div>';
    }
    const pfad = p.pfad ? '<p class="cms-notiz cms-pfad">' + escapeHtml(p.pfad) + '</p>' : '';
    return '<div class="cms-vorschau cms-vorschau-leer"><p>' + escapeHtml(p.hinweis || 'Kein Video oder Bild hinterlegt') + '</p>' + pfad + '</div>';
  }

  function trialReelLabel(beitrag) {
    const z = beitrag && beitrag.zusatz && typeof beitrag.zusatz === 'object' && !Array.isArray(beitrag.zusatz)
      ? beitrag.zusatz
      : null;
    const plattform = beitrag && beitrag.plattform_code;
    if (plattform && plattform !== 'instagram') return '';
    if (!z || !(z.trial_reel === true || z.trial_params)) return '';
    const roh = (z.trial_params && typeof z.trial_params === 'object' && !Array.isArray(z.trial_params)
      && z.trial_params.graduation_strategy)
      || z.trial_graduation_strategy
      || '';
    return String(roh).trim().toUpperCase() === 'SS_PERFORMANCE' ? 'Trial Reel · Auto' : 'Trial Reel';
  }

  function inhaltAbschnitte(beitrag) {
    const b = beitrag || {};
    const z = b.zusatz && typeof b.zusatz === 'object' ? b.zusatz : {};
    const felder = [];
    const nimm = (label, wert) => {
      const t = wert == null ? '' : String(wert).trim();
      if (t) felder.push({ label, wert: t });
    };
    nimm('Format', b.format);
    nimm('Sprache', b.sprache === 'en' ? 'English' : (b.sprache === 'de' ? 'Deutsch' : b.sprache));
    nimm('Prüfung', b.qc_notiz);
    nimm('Änderung', b.aenderung_notiz);
    nimm('Ergebnis', b.ergebnis);
    nimm('Externe Kennung', b.extern_id);
    nimm('Snapchat-Typ', z.snap_typ === 'story' ? 'Story' : (z.snap_typ === 'spotlight' ? 'Spotlight' : z.snap_typ));
    nimm('Snapchat-Tags', z.snap_tags);
    nimm('Snapchat-Link', z.snap_link);
    nimm('Snapchat-Sound', z.snap_sound);
    nimm('Subreddit', z.subreddit);
    nimm('Board', z.board_id);
    nimm('Publication', z.publication_id);
    nimm('Sichtbarkeit', z.privacy);
    const links = (Array.isArray(b.medien) ? b.medien : []).filter((m) => m && m.art === 'link' && m.url);
    for (const m of links) nimm(m.name && m.name !== m.url ? m.name : 'Link', m.url);
    return felder;
  }

  function inhaltHtml(beitrag) {
    const felder = inhaltAbschnitte(beitrag);
    if (!felder.length) return '';
    return '<details class="cms-inhalt"><summary>Weiterer Inhalt</summary><dl>'
      + felder.map((f) => '<dt>' + escapeHtml(f.label) + '</dt><dd>' + escapeHtml(f.wert) + '</dd>').join('')
      + '</dl></details>';
  }

  return {
    MARKEN, FORMATE, PIPELINE, ANSICHTEN, PLATTFORM, KONTO_ART,
    MAIN_HANDLES, MASSE_HANDLES, SNAP_HAUPT, SNAP_STADT, PLATTFORM_CODES,
    escapeHtml, markeVon, markeLabel, spracheFuer, spracheLabel, formatAus,
    pipelineVon, pipelineLabel, inFreigabe, kanalStand, passtBeitrag, passtKanal,
    gruppiereKanaele, plusTage, cmsFelder, fehlendeCmsSpalte, fehlendeMasseSpalte,
    kontoArtVon, kontoArtLabel, mischenVerboten, medienInfo,
    snapTypVon, snapExportText, snapZielUrl, snapCaptionText, snapDownloads, snapZusatzAus, plattformCodesErlaubt,
    trialReelLabel,
    httpsUrl, driveDateiId, driveVorschauUrl, medienVorschau, vorschauHtml, inhaltAbschnitte, inhaltHtml,
    medienLinksAusText, istBildMedium,
  };
});
