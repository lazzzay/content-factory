/* Morgen-Freigabe: Queue, Feedback, Gesten, Tastatur und Undo.
   Browser und Node nutzen dieselbe Datei. Keine Zugangsdaten, keine Netzaufrufe. */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.ReviewLogik = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const MARKEN_FILTER = [
    { id: '', label: 'Alle' },
    { id: 'brand-a', label: 'Brand A' },
    { id: 'brand-b', label: 'Brand B' },
    { id: 'brand-c', label: 'Brand C' },
  ];
  const QUICK_TAGS = [
    'Hook stärker',
    'Kürzer / knackiger',
    'Visual / Schnitt',
    'Caption anpassen',
    'Timing / Slot',
    'Brand-Ton',
  ];
  const NOTIZ_MAX = 1000;
  const UNDO_MS = 5000;
  const ACHSE_LOCK = 10;
  const SCHWELLE = 96;
  const FLICK_VX = 0.55;
  const FLICK_MIN = 28;
  const PROBE_MS = 90;
  const SLOT_MARKE = '[SLOT-BRIEF Cloud-Automatik]';

  function istSlotBriefLokal(beitrag) {
    const text = String((beitrag && beitrag.text) || '');
    const titel = String((beitrag && beitrag.titel) || '');
    return text.startsWith(SLOT_MARKE) || titel.startsWith('Slot-Brief ');
  }

  function slotPruefer(opt) {
    if (opt && typeof opt.istSlotBrief === 'function') return opt.istSlotBrief;
    const g = typeof globalThis !== 'undefined' ? globalThis : {};
    if (g.CloudAutomatikLogik && typeof g.CloudAutomatikLogik.istSlotBrief === 'function') {
      return g.CloudAutomatikLogik.istSlotBrief;
    }
    return istSlotBriefLokal;
  }

  function escapeHtml(s) {
    return (s == null ? '' : String(s)).replace(/[&<>"']/g, (c) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
    }[c]));
  }

  const VIDEO_FORMATE = ['Reel', 'TikTok', 'YouTube', 'Spotlight', 'Story'];
  const TEXT_PLATTFORMEN = ['linkedin', 'x', 'bluesky', 'mastodon', 'reddit', 'tumblr', 'substack', 'resend', 'xing', 'hashnode', 'medium', 'podcast'];
  const VIDEO_PLATTFORMEN = ['tiktok', 'youtube', 'snapchat'];

  function medienVon(beitrag) {
    return Array.isArray(beitrag && beitrag.medien) ? beitrag.medien.filter(Boolean) : [];
  }

  function mediumHatQuelle(medium) {
    if (!medium) return false;
    if (String(medium.pfad || '').trim()) return true;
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

  function mockupArt(beitrag) {
    const format = formatVon(beitrag);
    const p = beitrag && beitrag.plattform_code;
    const bildOhneVideo = hatBildQuelle(beitrag) && !hatVideoQuelle(beitrag);
    const slideshow = format === 'Karussell' || format === 'Slideshow';
    if (bildOhneVideo && (slideshow || p === 'tiktok' || p === 'instagram' || p === 'snapchat')) return 'karussell';
    if (slideshow && !hatVideoQuelle(beitrag)) return 'karussell';
    if (hatVideoQuelle(beitrag)) return 'reel';
    if (VIDEO_FORMATE.includes(format) || VIDEO_PLATTFORMEN.includes(p) || (p === 'instagram' && format === 'Reel')) return 'reel';
    if (format === 'Newsletter' || format === 'Substack' || p === 'substack' || p === 'resend') return 'newsletter';
    return 'feed';
  }

  function captionAusText(roh) {
    const text = String(roh || '').trim();
    if (!text) return '';
    const cap = text.match(/\[CAPTION\]\s*([\s\S]*?)(?=\n\s*\[[A-Z0-9ÄÖÜ _/-]+\]|$)/i);
    if (cap && cap[1].trim()) return cap[1].trim();
    const siehtNachSkriptAus = /\b\d{1,2}:\d{2}\b/.test(text) || /\[[A-Z][A-Z0-9 _/-]{2,}\]/.test(text);
    if (!siehtNachSkriptAus) return text;
    const zeilen = text.split('\n').filter((z) => {
      const t = z.trim();
      if (!t) return true;
      if (/^\d{1,2}:\d{2}(?:\s*[-–:]\s*\d{1,2}:\d{2})?/.test(t)) return false;
      if (/^\[[A-Z0-9ÄÖÜ _/-]+\]$/.test(t)) return false;
      if (/^(HOOK|SKRIPT|SCRIPT|SZENE|VOICEOVER|VO|B-ROLL|ONSCREEN)\b/i.test(t)) return false;
      return true;
    });
    return zeilen.join('\n').replace(/\n{3,}/g, '\n\n').trim();
  }

  function restNachZeilen(roh, anzahl) {
    const zeilen = String(roh || '').replace(/\r\n/g, '\n').split('\n');
    let gesehen = 0;
    let i = 0;
    while (i < zeilen.length && gesehen < anzahl) {
      if (zeilen[i].trim()) gesehen += 1;
      i += 1;
    }
    return zeilen.slice(i).join('\n').replace(/^\n+/, '').replace(/\s+$/, '');
  }

  function newsletterTeile(beitrag) {
    const b = beitrag || {};
    const titel = String(b.titel || '').trim();
    const text = String(b.text || '').replace(/\r\n/g, '\n').trim();
    const zeilen = text.split('\n').map((z) => z.trim()).filter(Boolean);
    const betreff = titel || zeilen[0] || 'Ohne Betreff';
    let preheader = '';
    let body = text;
    if (zeilen.length) {
      if (!titel) {
        preheader = zeilen[1] || '';
        body = restNachZeilen(text, preheader ? 2 : 1) || zeilen[0];
      } else if (zeilen[0] !== titel) {
        preheader = zeilen[0].slice(0, 140);
        body = restNachZeilen(text, 1);
      } else {
        preheader = (zeilen[1] || '').slice(0, 140);
        body = restNachZeilen(text, zeilen[1] ? 2 : 1) || text;
      }
    }
    return { betreff, preheader, body: body };
  }

  function markdownHtml(roh) {
    const text = String(roh || '').replace(/\r\n/g, '\n').trim();
    if (!text) return '<p></p>';
    const bloecke = text.split(/\n{2,}/);
    return bloecke.map((block) => {
      const zeilen = block.split('\n');
      if (zeilen.every((z) => /^\s*[-*]\s+/.test(z))) {
        return '<ul>' + zeilen.map((z) => '<li>' + inlineMd(z.replace(/^\s*[-*]\s+/, '')) + '</li>').join('') + '</ul>';
      }
      if (/^#{1,3}\s+/.test(zeilen[0]) && zeilen.length === 1) {
        const stufe = Math.min(3, (zeilen[0].match(/^#+/) || ['#'])[0].length);
        return '<h' + stufe + '>' + inlineMd(zeilen[0].replace(/^#{1,3}\s+/, '')) + '</h' + stufe + '>';
      }
      return '<p>' + zeilen.map(inlineMd).join('<br>') + '</p>';
    }).join('');
  }

  function inlineMd(roh) {
    let t = escapeHtml(roh);
    t = t.replace(/\[([^\]]+)\]\((https:\/\/[^)\s]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>');
    t = t.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
    t = t.replace(/\*([^*]+)\*/g, '<em>$1</em>');
    return t;
  }

  function quelleVon(medium, urlVon) {
    if (!medium) return '';
    if (typeof urlVon === 'function') {
      const fertig = urlVon(medium);
      if (fertig) return String(fertig);
    }
    return /^https:\/\//.test(String(medium.url || '')) ? String(medium.url) : '';
  }

  function bilderVon(beitrag, urlVon) {
    return medienVon(beitrag).filter((m) => istBildMedium(m) && (quelleVon(m, urlVon) || mediumHatQuelle(m)))
      .map((m) => ({ url: quelleVon(m, urlVon), name: m.name || m.pfad || 'Bild' }));
  }

  function videoVon(beitrag, urlVon) {
    const m = medienVon(beitrag).find((x) => istVideoMedium(x) && (quelleVon(x, urlVon) || mediumHatQuelle(x)));
    return m ? { url: quelleVon(m, urlVon), name: m.name || m.pfad || 'Video' } : null;
  }

  function handleVon(kanal) {
    const h = String((kanal && kanal.handle) || '').replace(/^@/, '');
    return h ? '@' + h : '';
  }

  function initialVon(kanal, beitrag) {
    const roh = String((kanal && kanal.handle) || (beitrag && beitrag.marke) || '?').replace(/^@/, '');
    return roh.slice(0, 1).toUpperCase();
  }

  function mockupHtml(beitrag, kanal, opt) {
    const o = opt || {};
    const art = mockupArt(beitrag);
    if (art === 'reel') return reelHtml(beitrag, kanal, o);
    if (art === 'karussell') return karussellHtml(beitrag, kanal, o);
    if (art === 'newsletter') return newsletterHtml(beitrag, kanal, o);
    return feedHtml(beitrag, kanal, o);
  }

  function ikon(name) {
    const pfade = {
      herz: 'M12 21s-7.2-4.4-9.3-8.2C.6 9.4 2.2 6 5.6 6c1.8 0 3.2 1 4 2.2C10.4 7 11.8 6 13.6 6c3.4 0 5 3.4 2.9 6.8C19.2 16.6 12 21 12 21z',
      kommentar: 'M4 5h16v10H8l-4 4V5z',
      teilen: 'M4 12v7h16v-7M12 3v12M8 7l4-4 4 4',
      merken: 'M7 4h10v16l-5-3-5 3V4z',
      plus: 'M12 5v14M5 12h14',
      mehr: 'M6 12h.01M12 12h.01M18 12h.01',
      play: 'M8 6l10 6-10 6V6z',
      pause: 'M7 6h3v12H7zm7 0h3v12h-3z',
      mute: 'M4 10v4h3l4 3V7L7 10H4zm12.5 2a3.5 3.5 0 0 0-1.5-2.9M18.5 12a6 6 0 0 0-2.2-4.6',
      laut: 'M4 10v4h3l4 3V7L7 10H4zm11 2a3 3 0 0 0-1.2-2.4',
      zoom: 'M8 3H5a2 2 0 0 0-2 2v3M16 3h3a2 2 0 0 1 2 2v3M8 21H5a2 2 0 0 1-2-2v-3M16 21h3a2 2 0 0 0 2-2v-3',
    };
    const fuellen = name === 'play' || name === 'pause';
    return '<svg class="review-ikon" viewBox="0 0 24 24" aria-hidden="true"><path d="' + (pfade[name] || pfade.mehr) + '" fill="' + (fuellen ? 'currentColor' : 'none') + '" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  }

  function reelHtml(beitrag, kanal, opt) {
    const p = (beitrag && beitrag.plattform_code) || '';
    const video = videoVon(beitrag, opt.urlVon);
    const caption = captionAusText(beitrag && beitrag.text);
    const handle = handleVon(kanal) || '@konto';
    const name = String((kanal && kanal.handle) || (beitrag && beitrag.marke) || 'konto').replace(/^@/, '');
    const hatQuelle = medienVon(beitrag).some(mediumHatQuelle);
    const skript = caption || String((beitrag && beitrag.text) || '').trim();
    const player = video && video.url
      ? '<video class="review-reel-video" playsinline preload="metadata" src="' + escapeHtml(video.url) + '"></video>'
      : (!hatQuelle
        ? '<div class="review-reel-warten review-medien-fehlen"><b>Medien fehlen</b>'
          + (skript ? '<p>' + escapeHtml(skript.slice(0, 280)) + '</p>' : '')
          + '</div>'
        : '<div class="review-reel-warten">Video wird geladen …</div>');
    const steuerung = video && video.url
      ? '<div class="review-reel-steuerung">'
        + '<button type="button" class="review-reel-knopf" data-play aria-label="Abspielen oder pausieren">' + ikon('play') + '</button>'
        + '<button type="button" class="review-reel-knopf" data-mute aria-label="Ton an oder aus">' + ikon('mute') + '</button>'
        + '</div>'
      : '';
    if (p === 'tiktok') {
      return '<div class="review-mock review-reel tiktok">'
        + '<div class="review-reel-buehne">' + player + steuerung
        + '<div class="review-tt-rail">'
        + '<span class="review-avatar plus">' + escapeHtml(initialVon(kanal, beitrag)) + '<i>+</i></span>'
        + '<span>' + ikon('herz') + '<small>Like</small></span>'
        + '<span>' + ikon('kommentar') + '<small>Kommentar</small></span>'
        + '<span>' + ikon('merken') + '<small>Merken</small></span>'
        + '<span>' + ikon('teilen') + '<small>Teilen</small></span>'
        + '<span class="review-disc" aria-hidden="true"></span>'
        + '</div>'
        + '<div class="review-tt-meta"><b>' + escapeHtml(handle) + '</b>'
        + (caption ? '<p data-caption-text>' + escapeHtml(caption) + '</p>' : '')
        + '<div class="review-sound">Originalton · ' + escapeHtml(name) + '</div></div>'
        + '</div></div>';
    }
    if (p === 'youtube') {
      return '<div class="review-mock review-reel youtube">'
        + '<div class="review-reel-buehne">' + player + steuerung
        + '<div class="review-yt-rail">'
        + '<span>' + ikon('herz') + '<small>Like</small></span>'
        + '<span>' + ikon('kommentar') + '<small>Kommentar</small></span>'
        + '<span>' + ikon('teilen') + '<small>Teilen</small></span>'
        + '</div>'
        + '<div class="review-yt-meta"><b>' + escapeHtml(name) + '</b>'
        + '<em>Abonnieren</em>'
        + (caption ? '<p>' + escapeHtml(caption) + '</p>' : '')
        + '</div></div></div>';
    }
    if (p === 'snapchat') {
      return '<div class="review-mock review-reel snap">'
        + '<div class="review-reel-buehne">' + player + steuerung
        + '<div class="review-snap-kopf"><span class="review-avatar">' + escapeHtml(initialVon(kanal, beitrag)) + '</span><b>' + escapeHtml(name) + '</b></div>'
        + (caption ? '<div class="review-snap-caption">' + escapeHtml(caption) + '</div>' : '')
        + '</div></div>';
    }
    return '<div class="review-mock review-reel instagram">'
      + '<div class="review-reel-buehne">' + player + steuerung
      + '<div class="review-ig-rail">'
      + '<span>' + ikon('herz') + '</span>'
      + '<span>' + ikon('kommentar') + '</span>'
      + '<span>' + ikon('teilen') + '</span>'
      + '<span>' + ikon('merken') + '</span>'
      + '<span class="review-disc" aria-hidden="true"></span>'
      + '</div>'
      + '<div class="review-ig-meta">'
      + '<div class="review-ig-zeile"><span class="review-avatar">' + escapeHtml(initialVon(kanal, beitrag)) + '</span><b>' + escapeHtml(handle) + '</b><em>Folgen</em></div>'
      + (caption ? '<p class="review-ig-caption" data-caption-text>' + escapeHtml(caption) + '</p>' : '')
      + '<div class="review-sound">♪ Originalton · ' + escapeHtml(name) + '</div>'
      + '</div></div></div>';
  }

  function karussellHtml(beitrag, kanal, opt) {
    const slides = bilderVon(beitrag, opt.urlVon);
    const n = Math.max(1, slides.length);
    const i = Math.max(0, Math.min(n - 1, Number(opt.slide) || 0));
    const slide = slides[i] || {};
    const tiktok = (beitrag && beitrag.plattform_code) === 'tiktok';
    const punkte = slides.map((_, k) => '<button type="button" class="review-punkt' + (k === i ? ' on' : '') + '" data-slide-zu="' + k + '" aria-label="Folie ' + (k + 1) + '"></button>').join('');
    const hatQuelle = medienVon(beitrag).some(mediumHatQuelle);
    const bild = slide.url
      ? '<img src="' + escapeHtml(slide.url) + '" alt="' + escapeHtml(slide.name || ('Folie ' + (i + 1))) + '" data-zoom-bild>'
        + zoomKnopfHtml()
      : (!hatQuelle
        ? '<div class="review-reel-warten review-medien-fehlen"><b>Medien fehlen</b></div>'
        : '<div class="review-reel-warten">Bild wird geladen …</div>');
    const caption = captionAusText(beitrag && beitrag.text);
    const handle = handleVon(kanal) || '';
    const ort = (beitrag && beitrag.marke) || '';
    const name = String((kanal && kanal.handle) || ort || 'konto').replace(/^@/, '');
    if (tiktok) {
      return '<div class="review-mock review-karussell tiktok" data-slide-index="' + i + '">'
        + '<div class="review-karussell-buehne">'
        + '<button type="button" class="review-slide-knopf" data-slide="-1" aria-label="Vorherige Folie">‹</button>'
        + bild
        + '<button type="button" class="review-slide-knopf" data-slide="1" aria-label="Nächste Folie">›</button>'
        + '<span class="review-slide-zahl">' + (slides.length ? (i + 1) + '/' + slides.length : '0/0') + '</span>'
        + '<div class="review-tt-rail">'
        + '<span class="review-avatar plus">' + escapeHtml(initialVon(kanal, beitrag)) + '<i>+</i></span>'
        + '<span>' + ikon('herz') + '<small>Like</small></span>'
        + '<span>' + ikon('kommentar') + '<small>Kommentar</small></span>'
        + '<span>' + ikon('merken') + '<small>Merken</small></span>'
        + '<span>' + ikon('teilen') + '<small>Teilen</small></span>'
        + '<span class="review-disc" aria-hidden="true"></span>'
        + '</div>'
        + '<div class="review-tt-meta"><b>' + escapeHtml(handle || ('@' + name)) + '</b>'
        + (caption ? '<p data-caption-text>' + escapeHtml(caption) + '</p>' : '')
        + '<div class="review-sound">Originalton · ' + escapeHtml(name) + '</div></div>'
        + '<div class="review-punkte tiktok">' + punkte + '</div>'
        + '</div></div>';
    }
    return '<div class="review-mock review-karussell instagram" data-slide-index="' + i + '">'
      + '<div class="review-profil">'
      + '<span class="review-avatar">' + escapeHtml(initialVon(kanal, beitrag)) + '</span>'
      + '<div><b>' + escapeHtml(handle || ort) + '</b><small>' + escapeHtml(ort) + '</small></div>'
      + '<span class="review-mehr-punkte" aria-hidden="true">•••</span></div>'
      + '<div class="review-karussell-buehne">'
      + '<button type="button" class="review-slide-knopf" data-slide="-1" aria-label="Vorherige Folie">‹</button>'
      + bild
      + '<button type="button" class="review-slide-knopf" data-slide="1" aria-label="Nächste Folie">›</button>'
      + '<span class="review-slide-zahl">' + (slides.length ? (i + 1) + '/' + slides.length : '0/0') + '</span>'
      + '</div>'
      + '<div class="review-ig-aktionen">'
      + '<span>' + ikon('herz') + '</span><span>' + ikon('kommentar') + '</span><span>' + ikon('teilen') + '</span>'
      + '<div class="review-punkte">' + punkte + '</div>'
      + '<span class="rechts">' + ikon('merken') + '</span>'
      + '</div>'
      + (caption ? '<p class="review-mock-caption"><b>' + escapeHtml(handle) + '</b> ' + escapeHtml(caption) + '</p>' : '')
      + '</div>';
  }

  function newsletterHtml(beitrag, kanal) {
    const teile = newsletterTeile(beitrag);
    const name = String((kanal && kanal.handle) || (beitrag && beitrag.marke) || 'Newsletter').replace(/^@/, '');
    const adresse = name.replace(/\s+/g, '').toLowerCase() + '@newsletter.local';
    const datum = beitrag && beitrag.geplant_fuer
      ? new Date(beitrag.geplant_fuer).toLocaleString('de-DE', { timeZone: 'Europe/Berlin', day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })
      : '';
    return '<div class="review-mock review-newsletter">'
      + '<div class="review-mail-toolbar">Posteingang</div>'
      + '<div class="review-mail-kopf"><span class="review-avatar">' + escapeHtml(name.slice(0, 1).toUpperCase()) + '</span>'
      + '<div><b>' + escapeHtml(name) + '</b><small>' + escapeHtml(adresse) + '</small></div>'
      + (datum ? '<time>' + escapeHtml(datum) + '</time>' : '')
      + '</div>'
      + '<h2>' + escapeHtml(teile.betreff) + '</h2>'
      + (teile.preheader ? '<p class="review-preheader">' + escapeHtml(teile.preheader) + '</p>' : '')
      + '<hr>'
      + '<div class="review-mail-body">' + markdownHtml(teile.body) + '</div>'
      + '</div>';
  }

  function feedHtml(beitrag, kanal, opt) {
    const p = (beitrag && beitrag.plattform_code) || 'text';
    const bilder = bilderVon(beitrag, opt.urlVon);
    const caption = captionAusText(beitrag && beitrag.text) || String((beitrag && beitrag.text) || '');
    const link = medienVon(beitrag).find((m) => m.art === 'link' && /^https:\/\//.test(String(m.url || '')) && !istBildMedium(m));
    const sub = beitrag && beitrag.zusatz && beitrag.zusatz.subreddit;
    const handle = handleVon(kanal);
    const name = String((kanal && kanal.handle) || (beitrag && beitrag.marke) || '').replace(/^@/, '');
    const zeit = 'vor 2 Std.';
    let kopf = '';
    if (p === 'reddit') {
      kopf = '<div class="review-profil"><span class="review-avatar">r</span><div><b>r/' + escapeHtml(sub || name || 'community') + '</b><small>u/' + escapeHtml(name) + ' · ' + zeit + '</small></div></div>';
    } else if (p === 'linkedin') {
      kopf = '<div class="review-profil"><span class="review-avatar">' + escapeHtml(initialVon(kanal, beitrag)) + '</span><div><b>' + escapeHtml(name) + '</b><small>' + escapeHtml((beitrag && beitrag.marke) || '') + ' · ' + zeit + '</small></div><span class="review-mehr-punkte">•••</span></div>';
    } else {
      kopf = '<div class="review-profil"><span class="review-avatar">' + escapeHtml(initialVon(kanal, beitrag)) + '</span><div><b>' + escapeHtml(name) + '</b><small>' + escapeHtml(handle) + ' · ' + zeit + '</small></div>'
        + (p === 'x' ? '<span class="review-mehr-punkte">•••</span>' : '') + '</div>';
    }
    const fuss = p === 'linkedin'
      ? '<div class="review-feed-fuss"><span>Gefällt mir</span><span>Kommentieren</span><span>Reposten</span><span>Senden</span></div>'
      : p === 'reddit'
        ? '<div class="review-feed-fuss"><span>▲ Vote</span><span>Kommentar</span><span>Teilen</span></div>'
        : p === 'tumblr'
          ? '<div class="review-feed-fuss"><span>♡</span><span>Reblog</span><span>Teilen</span></div>'
          : '<div class="review-feed-fuss"><span>' + ikon('kommentar') + '</span><span>' + ikon('teilen') + '</span><span>' + ikon('herz') + '</span><span>' + ikon('merken') + '</span></div>';
    return '<div class="review-mock review-feed feed-' + escapeHtml(p) + '">'
      + kopf
      + (beitrag && beitrag.titel && p !== 'x' && p !== 'bluesky' ? '<h2>' + escapeHtml(beitrag.titel) + '</h2>' : '')
      + '<div class="review-feed-text">' + markdownHtml(caption) + '</div>'
      + (bilder[0] && bilder[0].url
        ? '<div class="review-feed-bildkasten"><img class="review-feed-bild" src="' + escapeHtml(bilder[0].url) + '" alt="" data-zoom-bild>' + zoomKnopfHtml() + '</div>'
        : '')
      + (link ? '<a class="review-linkkarte" href="' + escapeHtml(link.url) + '" target="_blank" rel="noopener"><b>' + escapeHtml(link.name || 'Link') + '</b><small>' + escapeHtml(link.url) + '</small></a>' : '')
      + fuss
      + '</div>';
  }

  function pipelineVon(beitrag) {
    const stufe = beitrag && beitrag.pipeline;
    if (stufe === 'pruefung' || stufe === 'freigabe' || stufe === 'entwurf') return stufe;
    return 'entwurf';
  }

  function istReviewbar(beitrag, opt) {
    if (!beitrag) return false;
    if (beitrag.status !== 'entwurf') return false;
    if (beitrag.freigabe !== 'offen') return false;
    if (slotPruefer(opt)(beitrag)) return false;
    if (opt && opt.hatPipeline === false) return true;
    const stufe = pipelineVon(beitrag);
    return stufe === 'pruefung' || stufe === 'freigabe';
  }

  function geplantRang(beitrag) {
    if (!beitrag || beitrag.geplant_fuer == null || beitrag.geplant_fuer === '') return Number.POSITIVE_INFINITY;
    const t = new Date(beitrag.geplant_fuer).getTime();
    return Number.isNaN(t) ? Number.POSITIVE_INFINITY : t;
  }

  function queueFiltern(beitraege, opt) {
    const marke = (opt && opt.marke) || '';
    const nurSkripte = !!(opt && opt.skripte);
    return (Array.isArray(beitraege) ? beitraege : [])
      .filter((b) => istReviewbar(b, opt))
      .filter((b) => !marke || b.marke === marke)
      .filter((b) => (nurSkripte ? medienFehlen(b) : medienBereit(b)))
      .slice()
      .sort((a, b) => {
        const d = geplantRang(a) - geplantRang(b);
        if (d) return d;
        return (Number(a.id) || 0) - (Number(b.id) || 0);
      });
  }

  function zaehler(beitraege, opt) {
    return queueFiltern(beitraege, opt).length;
  }

  function zaehlerOffen(beitraege, opt, pendingId) {
    let liste = queueFiltern(beitraege, opt);
    if (pendingId != null && pendingId !== '') liste = ohneId(liste, pendingId);
    return liste.length;
  }

  function skriptZaehler(beitraege, opt) {
    return queueFiltern(beitraege, Object.assign({}, opt || {}, { skripte: true })).length;
  }

  function zaehlerText(n) {
    const zahl = Math.max(0, Number(n) || 0);
    return 'Noch ' + zahl + ' Posts offen';
  }

  function zaehlerTextKurz(n) {
    const zahl = Math.max(0, Number(n) || 0);
    return zahl + ' offen';
  }

  function skriptFilterText(n, kompakt) {
    const zahl = Math.max(0, Number(n) || 0);
    return kompakt ? ('Skripte (' + zahl + ')') : ('Nur Skripte / Medien fehlen (' + zahl + ')');
  }

  function skriptZaehlerText(n, kompakt) {
    const zahl = Math.max(0, Number(n) || 0);
    return kompakt ? (zahl + ' Skripte') : (zahl + ' Skripte ohne Medien');
  }

  function istTipp(eingabe) {
    const e = eingabe || {};
    const dx = Math.abs(Number(e.dx) || 0);
    const dy = Math.abs(Number(e.dy) || 0);
    const max = e.max == null ? 12 : Number(e.max);
    return dx <= max && dy <= max;
  }

  function lichtIndex(index, delta, anzahl) {
    const n = Math.max(1, Number(anzahl) || 1);
    const i = Number(index) || 0;
    const d = Number(delta) || 0;
    return ((i + d) % n + n) % n;
  }

  function karussellLeer() {
    return { aktiv: false, aktivId: null, startX: 0, startY: 0, erfasst: false };
  }

  function karussellStart(eingabe) {
    const e = eingabe || {};
    if (e.aufKnopf) return karussellLeer();
    return {
      aktiv: true,
      aktivId: e.pointerId,
      startX: Number(e.x) || 0,
      startY: Number(e.y) || 0,
      erfasst: false,
    };
  }

  function karussellSollErfassen(stand, eingabe) {
    const s = stand || karussellLeer();
    const e = eingabe || {};
    if (!s.aktiv || e.pointerId !== s.aktivId || s.erfasst) return false;
    const dx = (Number(e.x) || 0) - s.startX;
    const dy = (Number(e.y) || 0) - s.startY;
    return gestenAchse({ dx, dy }) === 'x';
  }

  function karussellEnde(stand, eingabe) {
    const s = stand || karussellLeer();
    const e = eingabe || {};
    if (e.aufKnopf || e.abbruch) return { stand: karussellLeer(), aktion: '', delta: 0 };
    if (!s.aktiv || e.pointerId !== s.aktivId) return { stand: s, aktion: '', delta: 0 };
    const dx = (Number(e.x) || 0) - s.startX;
    const dy = (Number(e.y) || 0) - s.startY;
    const leer = karussellLeer();
    if (istTipp({ dx, dy })) return { stand: leer, aktion: 'licht', delta: 0 };
    if (Math.abs(dx) < 40 || Math.abs(dx) < Math.abs(dy)) return { stand: leer, aktion: '', delta: 0 };
    return { stand: leer, aktion: 'blaettern', delta: dx < 0 ? 1 : -1 };
  }

  function zoomKnopfHtml() {
    return '<button type="button" class="review-zoom" data-zoom aria-label="Vollbild ansehen">' + ikon('zoom') + '</button>';
  }

  function reviewDatum(jetzt) {
    const d = jetzt instanceof Date ? jetzt : new Date(jetzt || Date.now());
    const teile = new Intl.DateTimeFormat('de-DE', {
      timeZone: 'Europe/Berlin', day: '2-digit', month: '2-digit',
    }).formatToParts(d);
    const tag = (teile.find((p) => p.type === 'day') || {}).value || '00';
    const monat = (teile.find((p) => p.type === 'month') || {}).value || '00';
    return tag + '.' + monat + '.';
  }

  function feedbackNotiz(eingabe) {
    const e = eingabe || {};
    const tags = (Array.isArray(e.tags) ? e.tags : [])
      .map((t) => String(t || '').trim())
      .filter(Boolean);
    const frei = String(e.text || '').trim();
    const ohne = !!e.ohneFeedback;
    const datum = e.datum || reviewDatum(e.jetzt);
    const kopf = '[Review ' + datum + ']';
    let rest = '';
    if (ohne && !tags.length && !frei) rest = 'Ohne Feedback';
    else if (tags.length && frei) rest = tags.join(', ') + ' — ' + frei;
    else if (tags.length) rest = tags.join(', ');
    else rest = frei;
    const note = (kopf + (rest ? ' ' + rest : '')).trim();
    return note.slice(0, NOTIZ_MAX);
  }

  function gestenAchse(eingabe) {
    const e = eingabe || {};
    if (e.achse === 'x' || e.achse === 'y') return e.achse;
    const dx = Number(e.dx) || 0;
    const dy = Number(e.dy) || 0;
    const lock = e.lock == null ? ACHSE_LOCK : Number(e.lock);
    if (Math.abs(dx) < lock && Math.abs(dy) < lock) return '';
    return Math.abs(dx) > Math.abs(dy) ? 'x' : 'y';
  }

  function vxAusProben(proben, jetzt) {
    const liste = Array.isArray(proben) ? proben.filter((p) => p && Number.isFinite(Number(p.x)) && Number.isFinite(Number(p.t))) : [];
    if (liste.length < 2) return 0;
    const tJetzt = jetzt == null ? Number(liste[liste.length - 1].t) : Number(jetzt);
    const fenster = liste.filter((p) => tJetzt - Number(p.t) <= PROBE_MS);
    const nutz = fenster.length >= 2 ? fenster : liste.slice(-2);
    const a = nutz[0];
    const b = nutz[nutz.length - 1];
    const dt = Math.max(1, Number(b.t) - Number(a.t));
    return (Number(b.x) - Number(a.x)) / dt;
  }

  function gestenEntscheidung(eingabe) {
    const e = eingabe || {};
    const dx = Number(e.dx) || 0;
    const achse = e.achse || gestenAchse(e);
    const schwelle = e.schwelle == null ? SCHWELLE : Number(e.schwelle);
    const vx = Number(e.vx) || 0;
    const flick = e.flick == null ? FLICK_VX : Number(e.flick);
    const flickMin = e.flickMin == null ? FLICK_MIN : Number(e.flickMin);
    if (achse === 'y') return 'keine';
    if (dx >= schwelle) return 'freigeben';
    if (dx <= -schwelle) return 'ueberarbeiten';
    if (Math.abs(dx) >= flickMin) {
      if (vx >= flick && dx > 0) return 'freigeben';
      if (vx <= -flick && dx < 0) return 'ueberarbeiten';
    }
    return 'keine';
  }

  function stempelStand(dx, schwelle) {
    const s = schwelle == null ? SCHWELLE : Number(schwelle);
    const x = Number(dx) || 0;
    const staerke = Math.max(0, Math.min(1, Math.abs(x) / s));
    if (x > 8) return { art: 'freigeben', staerke };
    if (x < -8) return { art: 'ueberarbeiten', staerke };
    return { art: '', staerke: 0 };
  }

  function kartenTransform(dx, dy) {
    const x = Number(dx) || 0;
    const y = Number(dy) || 0;
    const rot = Math.max(-18, Math.min(18, x / 18));
    return 'translate3d(' + x + 'px,' + y + 'px,0) rotate(' + rot + 'deg)';
  }

  function stapelFortschritt(dx, schwelle) {
    const s = schwelle == null ? SCHWELLE : Number(schwelle);
    if (!s) return 0;
    return Math.max(0, Math.min(1, Math.abs(Number(dx) || 0) / s));
  }

  function stapelStand(dx, schwelle) {
    const p = stapelFortschritt(dx, schwelle);
    const scale = 0.96 + 0.04 * p;
    const y = 10 * (1 - p);
    const opacity = 0.72 + 0.28 * p;
    return {
      fortschritt: p,
      transform: 'translate3d(0,' + y + 'px,0) scale(' + scale + ')',
      opacity,
    };
  }

  function rausTransform(dx, dy, breite) {
    const x = Number(dx) || 0;
    const y = (Number(dy) || 0) * 0.15;
    const richtung = x >= 0 ? 1 : -1;
    const w = Math.max(280, Number(breite) || 420);
    const zielX = richtung * Math.max(w * 1.28, Math.abs(x) + 96);
    const zielY = y + richtung * Math.min(28, Math.abs(y) + 10);
    const rot = Math.max(-22, Math.min(22, (x / 18) + richtung * 8));
    return 'translate3d(' + zielX + 'px,' + zielY + 'px,0) rotate(' + rot + 'deg)';
  }

  function zielInfo(ziel) {
    if (!ziel) return {};
    if (ziel.tagName || ziel.closest) {
      const tag = String(ziel.tagName || '').toLowerCase();
      const karussell = !!(ziel.closest && ziel.closest('.cms-vorschau-karussell, .review-karussell'));
      const video = tag === 'video' || !!(ziel.closest && ziel.closest('video, .review-reel-steuerung, .review-reel-video'));
      const knopf = tag === 'button' || !!(ziel.closest && ziel.closest('button'));
      const link = tag === 'a' || !!(ziel.closest && ziel.closest('a'));
      const feld = ['input', 'textarea', 'select'].includes(tag) || !!(ziel.closest && ziel.closest('input,textarea,select,[contenteditable]'));
      const zoom = !!(ziel.closest && ziel.closest('[data-zoom-bild], .review-feed-bildkasten, .review-licht'));
      return { tag, karussell, video, knopf, link, feld, zoom };
    }
    return ziel;
  }

  function darfKarteZiehen(ziel) {
    const z = zielInfo(ziel);
    if (z.karussell || z.video || z.knopf || z.link || z.feld || z.zoom) return false;
    return true;
  }

  function tastaturAktion(ev, ctx) {
    if (!ev) return '';
    if (ev.ctrlKey || ev.metaKey || ev.altKey || ev.shiftKey) return '';
    const sheetOffen = !!(ctx && ctx.sheetOffen);
    const lichtOffen = !!(ctx && ctx.lichtOffen);
    if (sheetOffen && ev.key === 'Escape') return 'sheet-zu';
    if (lichtOffen && ev.key === 'Escape') return 'licht-zu';
    const tag = String(ev.targetTag || (ev.target && ev.target.tagName) || '').toLowerCase();
    const editierbar = !!(ev.contentEditable || (ev.target && (ev.target.isContentEditable || (ev.target.closest && ev.target.closest('[contenteditable]')))));
    if (tag === 'input' || tag === 'textarea' || tag === 'select' || editierbar) return '';
    if (sheetOffen) return '';
    if (lichtOffen && ev.key === 'ArrowRight') return 'licht-weiter';
    if (lichtOffen && ev.key === 'ArrowLeft') return 'licht-zurueck';
    if (lichtOffen) return '';
    if (ev.key === 'Escape') return '';
    if (ev.key === 'ArrowRight') return 'freigeben';
    if (ev.key === 'ArrowLeft') return 'feedback';
    return '';
  }

  function undoLeer() {
    return { pending: null };
  }

  function undoPlanen(stand, eintrag, jetzt) {
    const t = jetzt == null ? Date.now() : Number(jetzt);
    return {
      pending: {
        id: eintrag && eintrag.id,
        art: eintrag && eintrag.art,
        vorher: (eintrag && eintrag.vorher) || null,
        notiz: (eintrag && eintrag.notiz) || '',
        start: t,
        dauer: (eintrag && eintrag.dauer) || UNDO_MS,
      },
    };
  }

  function undoAbbrechen(stand) {
    return { pending: null, abgebrochen: stand && stand.pending ? stand.pending : null };
  }

  function undoRest(stand, jetzt) {
    if (!stand || !stand.pending) return 0;
    const t = jetzt == null ? Date.now() : Number(jetzt);
    return Math.max(0, stand.pending.dauer - (t - stand.pending.start));
  }

  function undoFaellig(stand, jetzt) {
    return !!(stand && stand.pending) && undoRest(stand, jetzt) <= 0;
  }

  function undoAnteil(stand, jetzt) {
    if (!stand || !stand.pending) return 0;
    return undoRest(stand, jetzt) / stand.pending.dauer;
  }

  function skipNachHinten(queue, id) {
    const liste = Array.isArray(queue) ? queue.slice() : [];
    const i = liste.findIndex((b) => String(b.id) === String(id));
    if (i < 0) return liste;
    const [karte] = liste.splice(i, 1);
    liste.push(karte);
    return liste;
  }

  function ohneId(queue, id) {
    return (Array.isArray(queue) ? queue : []).filter((b) => String(b.id) !== String(id));
  }

  function zurueckNachOben(queue, karte) {
    const liste = ohneId(queue, karte && karte.id);
    if (karte) liste.unshift(karte);
    return liste;
  }

  return {
    MARKEN_FILTER, QUICK_TAGS, NOTIZ_MAX, UNDO_MS, ACHSE_LOCK, SCHWELLE, FLICK_VX, FLICK_MIN, PROBE_MS,
    escapeHtml, formatVon, brauchtMedien, medienBereit, medienFehlen, mockupArt,
    captionAusText, newsletterTeile, markdownHtml, mockupHtml, pipelineVon, ikon,
    bilderVon, zoomKnopfHtml, istTipp, lichtIndex,
    karussellLeer, karussellStart, karussellSollErfassen, karussellEnde,
    istSlotBriefLokal, istReviewbar, queueFiltern, zaehler, zaehlerOffen, skriptZaehler, zaehlerText,
    zaehlerTextKurz, skriptFilterText, skriptZaehlerText,
    reviewDatum, feedbackNotiz, gestenAchse, gestenEntscheidung, stempelStand,
    vxAusProben, stapelFortschritt, stapelStand, rausTransform,
    kartenTransform, darfKarteZiehen, tastaturAktion,
    undoLeer, undoPlanen, undoAbbrechen, undoRest, undoFaellig, undoAnteil,
    skipNachHinten, ohneId, zurueckNachOben,
  };
});
