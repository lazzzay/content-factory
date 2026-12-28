/* Adapter der offiziellen Schnittstellen. Ohne Zugangsdaten ist bereit() falsch und
   veroeffentlichen wird vom Lauf nicht aufgerufen. Begrenzte Plattformen (Kick, Medium, Twitch)
   senden nie: dort gibt es keine verlässliche Beitrags-Schnittstelle. */
import crypto from 'node:crypto';

function server(url) {
  const wert = String(url || '').replace(/\/$/, '');
  return /^https:\/\/[a-z0-9.-]+(?::\d+)?$/i.test(wert) ? wert : '';
}

function text(beitrag) {
  return String((beitrag && beitrag.text) || '').trim();
}

function titel(beitrag, fallback) {
  const eigen = String((beitrag && beitrag.titel) || '').trim();
  if (eigen) return eigen;
  const zeile = text(beitrag).split('\n').map((z) => z.trim()).find(Boolean) || '';
  return (zeile || fallback || '').slice(0, 100);
}

function httpsUrl(medium) {
  const url = medium && typeof medium.url === 'string' ? medium.url : '';
  return url.startsWith('https://') ? url : '';
}

function instagramIstVideo(medium) {
  if (!medium) return false;
  if (medium.art === 'video') return true;
  const wert = String(medium.url || medium.name || medium.pfad || '').split('?')[0].split('#')[0].toLowerCase();
  return /\.(mp4|mov|webm|m4v)$/.test(wert);
}

function instagramBildMedien(beitrag) {
  return (beitrag && Array.isArray(beitrag.medien) ? beitrag.medien : []).filter((medium) => {
    if (!medium || instagramIstVideo(medium)) return false;
    if (medium.art === 'bild' || medium.art === 'link') return true;
    return !medium.art && !!(medium.pfad || medium.url);
  });
}

function instagramUrlPrivat(url) {
  let parsed;
  try { parsed = new URL(url); } catch { return true; }
  if (parsed.protocol !== 'https:') return true;
  const host = parsed.hostname.toLowerCase();
  const pfad = parsed.pathname || '';
  if (host.endsWith('.private.blob.vercel-storage.com')) return true;
  if (host.endsWith('.blob.vercel-storage.com') && !host.endsWith('.public.blob.vercel-storage.com')) return true;
  if (/\/storage\/v1\/object\/(?:sign|authenticated)\//.test(pfad)) return true;
  if (/\/storage\/v1\/object\//.test(pfad) && !/\/storage\/v1\/object\/public\//.test(pfad)) return true;
  return false;
}

const TRIAL_STRATEGIEN = ['MANUAL', 'SS_PERFORMANCE'];
const TRIAL_FEHLER = 'Instagram Trial Reels erlauben als graduation_strategy nur MANUAL oder SS_PERFORMANCE.';

function instagramTrialParams(beitrag) {
  const z = beitrag && beitrag.zusatz && typeof beitrag.zusatz === 'object' && !Array.isArray(beitrag.zusatz)
    ? beitrag.zusatz
    : {};
  const hatParams = Object.prototype.hasOwnProperty.call(z, 'trial_params') && z.trial_params !== undefined;
  if (z.trial_reel === false && hatParams) {
    return { aktiv: true, fehler: 'Widersprüchliche Trial-Reel-Angaben.' };
  }
  if (!z.trial_reel && !hatParams) return { aktiv: false };
  if (hatParams && (z.trial_params == null || typeof z.trial_params !== 'object' || Array.isArray(z.trial_params))) {
    return { aktiv: true, fehler: TRIAL_FEHLER };
  }
  let roh = '';
  if (hatParams && z.trial_params.graduation_strategy != null && String(z.trial_params.graduation_strategy).trim()) {
    roh = z.trial_params.graduation_strategy;
  } else if (z.trial_graduation_strategy != null && String(z.trial_graduation_strategy).trim()) {
    roh = z.trial_graduation_strategy;
  }
  const strategy = String(roh || 'MANUAL').trim().toUpperCase();
  if (!TRIAL_STRATEGIEN.includes(strategy)) return { aktiv: true, fehler: TRIAL_FEHLER };
  return { aktiv: true, graduation_strategy: strategy };
}

function instagramOeffentlicheUrl(medium) {
  const url = httpsUrl(medium);
  if (!url) {
    return { ok: false, grund: 'Instagram braucht eine öffentliche https-Adresse des Mediums. Der private Speicher reicht nicht.' };
  }
  if (instagramUrlPrivat(url)) {
    return {
      ok: false,
      grund: 'Instagram kann private Adressen nicht laden (HTTP 403 ohne Token). Öffentliche https-Adresse verwenden, zum Beispiel aus öffentlichem Supabase Storage.',
    };
  }
  return { ok: true, url };
}

function bilderVon(beitrag) {
  return (beitrag && Array.isArray(beitrag.medien) ? beitrag.medien : [])
    .filter((m) => m && (m.art === 'bild' || (!m.art && (m.pfad || m.url))));
}

async function erstesBild(beitrag, io) {
  const medium = bilderVon(beitrag)[0];
  if (!medium) return null;
  if (io && typeof io.ladeMedium === 'function') {
    const datei = await io.ladeMedium(medium);
    if (datei && datei.bytes && datei.bytes.byteLength) return { medium, datei };
  }
  const url = httpsUrl(medium);
  if (url && io && typeof io.sende === 'function') {
    const res = await io.sende(url);
    if (res && res.ok) {
      const puffer = await res.arrayBuffer();
      return {
        medium,
        datei: {
          bytes: new Uint8Array(puffer),
          typ: (res.headers && res.headers.get && res.headers.get('content-type')) || 'image/jpeg',
          name: medium.name || 'bild.jpg',
        },
      };
    }
  }
  return { medium, datei: null };
}

function htmlAusText(roh) {
  return String(roh || '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/\n/g, '<br>');
}

function apiFehlertext(json) {
  if (!json || typeof json !== 'object') return '';
  const kandidaten = [
    json.error && typeof json.error === 'object' ? json.error.message : json.error,
    json.message,
    json.error_description,
    json.detail,
    json.title,
  ];
  for (const wert of kandidaten) {
    if (typeof wert === 'string' && wert.trim()) return wert.trim().slice(0, 160);
  }
  return '';
}

async function antwortLesen(res) {
  let json = {};
  try { json = await res.json(); } catch { json = {}; }
  if (!res || !res.ok) {
    const extra = apiFehlertext(json);
    return { ok: false, grund: 'HTTP ' + ((res && res.status) || 0) + (extra ? ': ' + extra : ''), json };
  }
  return { ok: true, json, headers: res.headers };
}

const GRAPH = 'https://graph.facebook.com/v23.0';

async function pause(io, ms) {
  if (io && typeof io.warte === 'function') return io.warte(ms);
  await new Promise((fertig) => setTimeout(fertig, ms));
}

async function instagramContainerBereit(creationId, token, io, video) {
  const limit = video ? 90000 : 30000;
  const start = Date.now();
  let zuletzt = '';
  while (Date.now() - start <= limit) {
    const stand = await antwortLesen(await io.sende(
      GRAPH + '/' + encodeURIComponent(creationId) + '?fields=status_code,status',
      { headers: { Authorization: 'Bearer ' + token, Accept: 'application/json' } },
    ));
    const code = stand.json && stand.json.status_code;
    zuletzt = code || stand.grund || zuletzt;
    if (code === 'FINISHED' || code === 'PUBLISHED') return { ok: true };
    if (code === 'ERROR' || code === 'EXPIRED') {
      const detail = stand.json && stand.json.status ? ': ' + String(stand.json.status).slice(0, 120) : '';
      return { ok: false, grund: 'Instagram-Container ' + code + detail };
    }
    if (!stand.ok && stand.grund && !code) return { ok: false, grund: stand.grund };
    await pause(io, 3000);
  }
  return { ok: false, grund: 'Instagram-Container nicht rechtzeitig fertig' + (zuletzt ? ' (' + zuletzt + ')' : '') };
}

function oauthSignatur({ method, url, params, consumerSecret, tokenSecret }) {
  const kodiert = (s) => encodeURIComponent(s).replace(/[!'()*]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase());
  const paare = Object.keys(params).sort().map((k) => `${kodiert(k)}=${kodiert(params[k])}`).join('&');
  const basis = [method.toUpperCase(), kodiert(url), kodiert(paare)].join('&');
  const key = `${kodiert(consumerSecret)}&${kodiert(tokenSecret || '')}`;
  return crypto.createHmac('sha1', key).update(basis).digest('base64');
}

const mastodon = {
  code: 'mastodon',
  kannSenden: true,
  bereit(z) { return !!(z && z.token && server(z.server)); },
  pruefe(b) {
    const t = text(b);
    if (!t) return { ok: false, grund: 'Mastodon braucht einen Text.' };
    if ([...t].length > 500) return { ok: false, grund: 'Mastodon nimmt höchstens 500 Zeichen.' };
    return { ok: true };
  },
  async veroeffentlichen(b, z, io) {
    const basis = server(z.server);
    const ids = [];
    for (const medium of b.medien || []) {
      const datei = await io.ladeMedium(medium);
      if (!datei) return { ok: false, grund: 'Medium nicht lesbar' };
      const form = new FormData();
      form.append('file', new Blob([datei.bytes], { type: datei.typ }), datei.name);
      const up = await antwortLesen(await io.sende(basis + '/api/v1/media', {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + z.token, Accept: 'application/json' },
        body: form,
      }));
      if (!up.ok || !up.json.id) return { ok: false, grund: up.grund || 'Medium ohne Kennung' };
      ids.push(up.json.id);
    }
    const res = await antwortLesen(await io.sende(basis + '/api/v1/statuses', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + z.token, 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ status: text(b), visibility: 'public', media_ids: ids }),
    }));
    if (!res.ok || !res.json.id) return { ok: false, grund: res.grund || 'Mastodon ohne Kennung' };
    return { ok: true, extern_id: String(res.json.id) };
  },
};

const bluesky = {
  code: 'bluesky',
  kannSenden: true,
  bereit(z) { return !!(z && z.identifier && z.passwort && server(z.server || 'https://bsky.social')); },
  pruefe(b) {
    const t = text(b);
    if (!t) return { ok: false, grund: 'Bluesky braucht einen Text.' };
    if ([...t].length > 300) return { ok: false, grund: 'Bluesky nimmt höchstens 300 Zeichen.' };
    if (bilderVon(b).length > 4) return { ok: false, grund: 'Bluesky nimmt höchstens 4 Bilder.' };
    return { ok: true };
  },
  async veroeffentlichen(b, z, io) {
    const basis = server(z.server || 'https://bsky.social');
    const sitzung = await antwortLesen(await io.sende(basis + '/xrpc/com.atproto.server.createSession', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ identifier: z.identifier, password: z.passwort }),
    }));
    if (!sitzung.ok || !sitzung.json.accessJwt || !sitzung.json.did) return { ok: false, grund: sitzung.grund || 'Bluesky-Anmeldung ohne Sitzung' };
    const record = { $type: 'app.bsky.feed.post', text: text(b), createdAt: new Date().toISOString() };
    const bilder = [];
    for (const medium of bilderVon(b).slice(0, 4)) {
      const geladen = await erstesBild({ medien: [medium] }, io);
      if (!geladen || !geladen.datei) return { ok: false, grund: 'Bluesky-Bild nicht lesbar' };
      const hoch = await antwortLesen(await io.sende(basis + '/xrpc/com.atproto.repo.uploadBlob', {
        method: 'POST',
        headers: {
          Authorization: 'Bearer ' + sitzung.json.accessJwt,
          'Content-Type': geladen.datei.typ || 'image/jpeg',
        },
        body: geladen.datei.bytes,
      }));
      if (!hoch.ok || !hoch.json.blob) return { ok: false, grund: hoch.grund || 'Bluesky-Blob ohne Kennung' };
      bilder.push({ alt: medium.name || '', image: hoch.json.blob });
    }
    if (bilder.length) record.embed = { $type: 'app.bsky.embed.images', images: bilder };
    const res = await antwortLesen(await io.sende(basis + '/xrpc/com.atproto.repo.createRecord', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + sitzung.json.accessJwt, 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({
        repo: sitzung.json.did,
        collection: 'app.bsky.feed.post',
        record,
      }),
    }));
    if (!res.ok || !res.json.uri) return { ok: false, grund: res.grund || 'Bluesky ohne Kennung' };
    return { ok: true, extern_id: String(res.json.uri) };
  },
};

function xOauth(z) {
  if (!z) return null;
  const refresh_token = zugangText(z.refresh_token);
  const client_id = zugangText(z.client_id);
  const client_secret = zugangText(z.client_secret);
  if (refresh_token && client_id) return { refresh_token, client_id, client_secret };
  return null;
}

function xBereit(z) {
  return !!(zugangText(z && z.token) || xOauth(z));
}

function xTokenNochGueltig(z) {
  const token = zugangText(z && z.token);
  const roh = z && z.expires_at;
  if (!token || roh == null || roh === '') return false;
  const n = Number(roh);
  const bis = Number.isFinite(n) && n > 1e12 ? n : Date.parse(String(roh));
  if (!Number.isFinite(bis)) return false;
  return bis > Date.now() + 90 * 1000;
}

function xOhneGeheim(text, werte) {
  let s = ohneGeheim(text, werte);
  s = s.replace(/[A-Za-z0-9_-]{20,}\.[A-Za-z0-9._~+/-]{10,}/g, '[entfernt]');
  return s.replace(/\s+/g, ' ').trim().slice(0, 160);
}

function xOauthFehlertext(json, status, geheim) {
  const roh = oauthFehlertext(json, status, geheim).replace('YouTube-Anmeldung fehlgeschlagen', 'X-Anmeldung fehlgeschlagen');
  return xOhneGeheim(roh, geheim) || 'X-Anmeldung fehlgeschlagen';
}

function xGrund(grund, fallback, geheim) {
  return xOhneGeheim(grund || '', geheim) || fallback;
}

function xAblaufIso(expiresIn) {
  const sek = Number(expiresIn);
  const dauer = Number.isFinite(sek) && sek > 0 ? sek : 7200;
  return new Date(Date.now() + dauer * 1000).toISOString();
}

async function xTokenSpeichern(z, io, b, felder) {
  if (z && typeof z === 'object') {
    if (felder.token) z.token = felder.token;
    if (felder.refresh_token) z.refresh_token = felder.refresh_token;
    if (felder.expires_at) z.expires_at = felder.expires_at;
  }
  const schluessel = (b && b.schluessel) || (z && z.schluessel) || '';
  if (!schluessel || !io || typeof io.speichereKanalZugang !== 'function') return { ok: true };
  try {
    const gespeichert = await io.speichereKanalZugang(schluessel, felder);
    if (gespeichert && gespeichert.ok) return { ok: true };
    return { ok: false, grund: 'X-Anmeldung erneuert, aber nicht gespeichert' };
  } catch {
    return { ok: false, grund: 'X-Anmeldung erneuert, aber nicht gespeichert' };
  }
}

async function xToken(z, io, b) {
  const oauth = xOauth(z);
  const statisch = zugangText(z && z.token);
  const geheim = [oauth && oauth.refresh_token, oauth && oauth.client_secret, oauth && oauth.client_id, statisch].filter(Boolean);
  if (!oauth) {
    if (!statisch) return { ok: false, grund: 'X ohne Zugang' };
    return { ok: true, token: statisch, geheim };
  }
  if (xTokenNochGueltig(z)) return { ok: true, token: statisch, geheim };
  try {
    const form = new URLSearchParams({
      grant_type: 'refresh_token',
      refresh_token: oauth.refresh_token,
    });
    const headers = {
      'Content-Type': 'application/x-www-form-urlencoded',
      Accept: 'application/json',
    };
    if (oauth.client_secret) {
      headers.Authorization = 'Basic ' + Buffer.from(oauth.client_id + ':' + oauth.client_secret).toString('base64');
    } else {
      form.set('client_id', oauth.client_id);
    }
    const res = await io.sende('https://api.x.com/2/oauth2/token', {
      method: 'POST',
      headers,
      body: form.toString(),
    });
    const gelesen = await antwortLesen(res);
    const access = gelesen.ok && gelesen.json && typeof gelesen.json.access_token === 'string'
      ? gelesen.json.access_token.trim()
      : '';
    if (!access) {
      if (!gelesen.ok) return { ok: false, grund: xOauthFehlertext(gelesen.json, res && res.status, geheim) };
      return { ok: false, grund: 'X-Anmeldung fehlgeschlagen' };
    }
    const neuRefresh = gelesen.json && typeof gelesen.json.refresh_token === 'string'
      ? gelesen.json.refresh_token.trim()
      : '';
    const felder = {
      token: access,
      refresh_token: neuRefresh || oauth.refresh_token,
      expires_at: xAblaufIso(gelesen.json && gelesen.json.expires_in),
    };
    const gespeichert = await xTokenSpeichern(z, io, b, felder);
    if (!gespeichert.ok) return { ok: false, grund: gespeichert.grund };
    return { ok: true, token: access, geheim: [...geheim, access, felder.refresh_token] };
  } catch {
    return { ok: false, grund: 'X-Anmeldung fehlgeschlagen' };
  }
}

const x = {
  code: 'x',
  kannSenden: true,
  bereit(z) { return xBereit(z); },
  pruefe(b) {
    const t = text(b);
    if (!t) return { ok: false, grund: 'X braucht einen Text.' };
    if ([...t].length > 280) return { ok: false, grund: 'X nimmt höchstens 280 Zeichen.' };
    if (bilderVon(b).length > 4) return { ok: false, grund: 'X nimmt höchstens 4 Bilder.' };
    return { ok: true };
  },
  async veroeffentlichen(b, z, io) {
    const auth = await xToken(z, io, b);
    if (!auth.ok) return { ok: false, grund: auth.grund };
    const token = auth.token;
    const geheim = auth.geheim || [];
    const mediaIds = [];
    for (const medium of bilderVon(b).slice(0, 4)) {
      const geladen = await erstesBild({ medien: [medium] }, io);
      if (!geladen || !geladen.datei) return { ok: false, grund: 'X-Bild nicht lesbar' };
      const form = new FormData();
      form.append('media', new Blob([geladen.datei.bytes], { type: geladen.datei.typ || 'image/jpeg' }), geladen.datei.name || 'bild.jpg');
      form.append('media_category', 'tweet_image');
      const hoch = await antwortLesen(await io.sende('https://api.x.com/2/media/upload', {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + token, Accept: 'application/json' },
        body: form,
      }));
      const mediaId = hoch.ok && hoch.json.data && (hoch.json.data.id || hoch.json.data.media_id_string);
      if (!mediaId) return { ok: false, grund: xGrund(hoch.grund, 'X-Medium ohne Kennung', geheim) };
      mediaIds.push(String(mediaId));
    }
    const body = { text: text(b) };
    if (mediaIds.length) body.media = { media_ids: mediaIds };
    const res = await antwortLesen(await io.sende('https://api.x.com/2/tweets', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(body),
    }));
    const id = res.ok && res.json.data && res.json.data.id;
    if (!id) return { ok: false, grund: xGrund(res.grund, 'X ohne Kennung', geheim) };
    return { ok: true, extern_id: String(id) };
  },
};

const linkedin = {
  code: 'linkedin',
  kannSenden: true,
  bereit(z) { return !!(z && z.token && /^urn:li:(person|organization):[A-Za-z0-9_-]+$/.test(z.autor || '')); },
  pruefe(b) {
    const t = text(b);
    if (!t) return { ok: false, grund: 'LinkedIn braucht einen Text.' };
    if ([...t].length > 3000) return { ok: false, grund: 'LinkedIn nimmt höchstens 3000 Zeichen.' };
    if (bilderVon(b).length > 1) return { ok: false, grund: 'LinkedIn nimmt hier ein Bild je Beitrag.' };
    return { ok: true };
  },
  async veroeffentlichen(b, z, io) {
    const kopf = {
      Authorization: 'Bearer ' + z.token,
      'Content-Type': 'application/json',
      'X-Restli-Protocol-Version': '2.0.0',
      'LinkedIn-Version': '202510',
    };
    const body = {
      author: z.autor,
      commentary: text(b),
      visibility: 'PUBLIC',
      distribution: { feedDistribution: 'MAIN_FEED', targetEntities: [], thirdPartyDistributionChannels: [] },
      lifecycleState: 'PUBLISHED',
      isReshareDisabledByAuthor: false,
    };
    if (bilderVon(b).length) {
      const geladen = await erstesBild(b, io);
      if (!geladen || !geladen.datei) return { ok: false, grund: 'LinkedIn-Bild nicht lesbar' };
      const start = await antwortLesen(await io.sende('https://api.linkedin.com/rest/images?action=initializeUpload', {
        method: 'POST',
        headers: kopf,
        body: JSON.stringify({ initializeUploadRequest: { owner: z.autor } }),
      }));
      const wert = start.ok && start.json.value;
      const uploadUrl = wert && wert.uploadUrl;
      const image = wert && wert.image;
      if (!uploadUrl || !String(uploadUrl).startsWith('https://') || !image) {
        return { ok: false, grund: start.grund || 'LinkedIn ohne Upload-Adresse' };
      }
      const hoch = await io.sende(uploadUrl, {
        method: 'PUT',
        headers: { Authorization: 'Bearer ' + z.token, 'Content-Type': geladen.datei.typ || 'image/jpeg' },
        body: geladen.datei.bytes,
      });
      if (!hoch.ok) return { ok: false, grund: 'LinkedIn-Upload HTTP ' + hoch.status };
      body.content = { media: { id: image } };
    }
    const res = await io.sende('https://api.linkedin.com/rest/posts', {
      method: 'POST',
      headers: kopf,
      body: JSON.stringify(body),
    });
    const gelesen = await antwortLesen(res);
    const id = res.headers && res.headers.get && res.headers.get('x-restli-id');
    if (!gelesen.ok || !id) return { ok: false, grund: gelesen.grund || 'LinkedIn ohne Kennung' };
    return { ok: true, extern_id: String(id) };
  },
};

const reddit = {
  code: 'reddit',
  kannSenden: true,
  bereit(z) { return !!(z && z.token); },
  pruefe(b) {
    const sub = String((b.zusatz && b.zusatz.subreddit) || '').replace(/^r\//, '');
    if (!/^[A-Za-z0-9_]{2,21}$/.test(sub)) return { ok: false, grund: 'Reddit braucht das Subreddit im Zusatz.' };
    if (!text(b) && !titel(b)) return { ok: false, grund: 'Reddit braucht einen Text.' };
    if ((b.medien || []).length) return { ok: false, grund: 'Reddit-Medien sind noch nicht angeschlossen. Nichts gesendet.' };
    return { ok: true };
  },
  async veroeffentlichen(b, z, io) {
    const sub = String(b.zusatz.subreddit).replace(/^r\//, '');
    const form = new URLSearchParams({
      sr: sub, kind: 'self', title: titel(b, 'Beitrag').slice(0, 300), text: text(b), api_type: 'json', resubmit: 'true',
    });
    const res = await antwortLesen(await io.sende('https://oauth.reddit.com/api/submit', {
      method: 'POST',
      headers: {
        Authorization: 'Bearer ' + z.token,
        'Content-Type': 'application/x-www-form-urlencoded',
        'User-Agent': z.user_agent || 'content-factory-posting/1.0',
      },
      body: form.toString(),
    }));
    const id = res.ok && res.json.json && res.json.json.data && (res.json.json.data.id || res.json.json.data.name);
    if (!id) return { ok: false, grund: res.grund || 'Reddit ohne Kennung' };
    return { ok: true, extern_id: String(id) };
  },
};

const tumblr = {
  code: 'tumblr',
  kannSenden: true,
  bereit(z) { return !!(z && z.api_key && z.api_secret && z.token && z.token_secret && z.blog); },
  pruefe(b) {
    if (!text(b) && !bilderVon(b).length) return { ok: false, grund: 'Tumblr braucht einen Text oder ein Bild.' };
    return { ok: true };
  },
  async veroeffentlichen(b, z, io) {
    const blog = encodeURIComponent(z.blog);
    const url = `https://api.tumblr.com/v2/blog/${blog}/posts`;
    const nonce = crypto.randomBytes(8).toString('hex');
    const timestamp = String(Math.floor(Date.now() / 1000));
    const oauth = {
      oauth_consumer_key: z.api_key,
      oauth_nonce: nonce,
      oauth_signature_method: 'HMAC-SHA1',
      oauth_timestamp: timestamp,
      oauth_token: z.token,
      oauth_version: '1.0',
    };
    oauth.oauth_signature = oauthSignatur({
      method: 'POST', url, params: oauth, consumerSecret: z.api_secret, tokenSecret: z.token_secret,
    });
    const header = 'OAuth ' + Object.keys(oauth).sort().map((k) => `${k}="${encodeURIComponent(oauth[k])}"`).join(', ');
    const content = [];
    if (text(b)) content.push({ type: 'text', text: text(b) });
    let body;
    let headers = { Authorization: header, Accept: 'application/json' };
    if (bilderVon(b).length) {
      const medium = bilderVon(b)[0];
      const oeffentlich = httpsUrl(medium);
      if (oeffentlich) {
        content.push({ type: 'image', media: [{ type: 'image/jpeg', url: oeffentlich }] });
        headers['Content-Type'] = 'application/json';
        body = JSON.stringify({ content, state: 'published' });
      } else {
        const geladen = await erstesBild(b, io);
        if (!geladen || !geladen.datei) return { ok: false, grund: 'Tumblr-Bild nicht lesbar' };
        content.push({ type: 'image', media: [{ type: geladen.datei.typ || 'image/jpeg', identifier: 'bild0' }] });
        const form = new FormData();
        form.append('json', JSON.stringify({ content, state: 'published' }));
        form.append('bild0', new Blob([geladen.datei.bytes], { type: geladen.datei.typ || 'image/jpeg' }), geladen.datei.name || 'bild.jpg');
        body = form;
      }
    } else {
      headers['Content-Type'] = 'application/json';
      body = JSON.stringify({ content, state: 'published' });
    }
    const res = await antwortLesen(await io.sende(url, { method: 'POST', headers, body }));
    const id = res.ok && res.json.response && res.json.response.id;
    if (!id) return { ok: false, grund: res.grund || 'Tumblr ohne Kennung' };
    return { ok: true, extern_id: String(id) };
  },
};

const hashnode = {
  code: 'hashnode',
  kannSenden: true,
  bereit(z) { return !!(z && z.token && (z.publication_id)); },
  pruefe(b, z) {
    const publication = (b.zusatz && b.zusatz.publication_id) || (z && z.publication_id);
    if (!publication) return { ok: false, grund: 'Hashnode braucht eine publication_id.' };
    if (!text(b)) return { ok: false, grund: 'Hashnode braucht einen Text.' };
    if (!titel(b)) return { ok: false, grund: 'Hashnode braucht einen Titel.' };
    return { ok: true };
  },
  async veroeffentlichen(b, z, io) {
    const publicationId = (b.zusatz && b.zusatz.publication_id) || z.publication_id;
    const res = await antwortLesen(await io.sende('https://gql.hashnode.com', {
      method: 'POST',
      headers: { Authorization: z.token, 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({
        query: 'mutation PublishPost($input: PublishPostInput!) { publishPost(input: $input) { post { id url } } }',
        variables: { input: { title: titel(b).slice(0, 150), contentMarkdown: text(b), publicationId } },
      }),
    }));
    const post = res.ok && res.json.data && res.json.data.publishPost && res.json.data.publishPost.post;
    if (!post || !post.id) return { ok: false, grund: res.grund || 'Hashnode ohne Kennung' };
    return { ok: true, extern_id: String(post.id) };
  },
};

async function instagramKarussellSenden(b, z, io, bilder) {
  const basis = `${GRAPH}/${z.ig_user_id}`;
  const kopf = { Authorization: 'Bearer ' + z.token, 'Content-Type': 'application/json', Accept: 'application/json' };
  const kinder = [];
  for (let i = 0; i < bilder.length; i += 1) {
    const oeffentlich = instagramOeffentlicheUrl(bilder[i]);
    if (!oeffentlich.ok) {
      return { ok: false, grund: 'Instagram-Karussell Bild ' + (i + 1) + ': ' + oeffentlich.grund };
    }
    const anlage = await antwortLesen(await io.sende(basis + '/media', {
      method: 'POST',
      headers: kopf,
      body: JSON.stringify({ image_url: oeffentlich.url, is_carousel_item: true }),
    }));
    if (!anlage.ok || !anlage.json.id) {
      return { ok: false, grund: 'Instagram-Karussell Bild ' + (i + 1) + ': ' + (anlage.grund || 'ohne Container') };
    }
    const bereit = await instagramContainerBereit(anlage.json.id, z.token, io, false);
    if (!bereit.ok) {
      return { ok: false, grund: 'Instagram-Karussell Bild ' + (i + 1) + ': ' + bereit.grund };
    }
    kinder.push(String(anlage.json.id));
  }
  const parent = await antwortLesen(await io.sende(basis + '/media', {
    method: 'POST',
    headers: kopf,
    body: JSON.stringify({ media_type: 'CAROUSEL', children: kinder.join(','), caption: text(b) }),
  }));
  if (!parent.ok || !parent.json.id) return { ok: false, grund: parent.grund || 'Instagram ohne Karussell-Container' };
  const bereit = await instagramContainerBereit(parent.json.id, z.token, io, false);
  if (!bereit.ok) return bereit;
  const res = await antwortLesen(await io.sende(basis + '/media_publish', {
    method: 'POST',
    headers: kopf,
    body: JSON.stringify({ creation_id: parent.json.id }),
  }));
  if (!res.ok || !res.json.id) return { ok: false, grund: res.grund || 'Instagram ohne Kennung' };
  return { ok: true, extern_id: String(res.json.id) };
}

const instagram = {
  code: 'instagram',
  kannSenden: true,
  bereit(z) { return !!(z && z.token && /^\d{5,}$/.test(z.ig_user_id || '')); },
  pruefe(b) {
    if ([...text(b)].length > 2200) return { ok: false, grund: 'Instagram nimmt höchstens 2200 Zeichen.' };
    const video = (b.medien || []).some((m) => m && m.art === 'video');
    const bilder = instagramBildMedien(b);
    const trial = instagramTrialParams(b);
    if (trial.aktiv && trial.fehler) return { ok: false, grund: trial.fehler };
    if (trial.aktiv && !video) {
      return { ok: false, grund: 'Instagram Trial Reels funktionieren nur mit einem einzelnen Video (media_type=REELS).' };
    }
    if (!video && bilder.length > 10) return { ok: false, grund: 'Instagram nimmt höchstens 10 Bilder im Karussell.' };
    if (!video && bilder.length >= 2) {
      for (let i = 0; i < bilder.length; i += 1) {
        const oeffentlich = instagramOeffentlicheUrl(bilder[i]);
        if (!oeffentlich.ok) {
          return { ok: false, grund: 'Instagram-Karussell Bild ' + (i + 1) + ': ' + oeffentlich.grund };
        }
      }
      return { ok: true };
    }
    const url = (b.medien || []).map(httpsUrl).find(Boolean);
    if (!url) return { ok: false, grund: 'Instagram braucht eine öffentliche https-Adresse des Mediums. Der private Speicher reicht nicht.' };
    return { ok: true };
  },
  async veroeffentlichen(b, z, io) {
    const video = (b.medien || []).some((m) => m && m.art === 'video');
    const bilder = instagramBildMedien(b);
    const trial = instagramTrialParams(b);
    if (trial.aktiv && trial.fehler) return { ok: false, grund: trial.fehler };
    if (trial.aktiv && !video) {
      return { ok: false, grund: 'Instagram Trial Reels funktionieren nur mit einem einzelnen Video (media_type=REELS).' };
    }
    if (!video && bilder.length >= 2) {
      if (bilder.length > 10) return { ok: false, grund: 'Instagram nimmt höchstens 10 Bilder im Karussell.' };
      return instagramKarussellSenden(b, z, io, bilder);
    }
    const url = (b.medien || []).map(httpsUrl).find(Boolean);
    const basis = `${GRAPH}/${z.ig_user_id}`;
    const reelBody = { media_type: 'REELS', video_url: url, caption: text(b) };
    if (video && trial.aktiv) reelBody.trial_params = { graduation_strategy: trial.graduation_strategy };
    const anlage = await antwortLesen(await io.sende(basis + '/media', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + z.token, 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(video ? reelBody : { image_url: url, caption: text(b) }),
    }));
    if (!anlage.ok || !anlage.json.id) return { ok: false, grund: anlage.grund || 'Instagram ohne Container' };
    const bereit = await instagramContainerBereit(anlage.json.id, z.token, io, video);
    if (!bereit.ok) return bereit;
    const res = await antwortLesen(await io.sende(basis + '/media_publish', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + z.token, 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ creation_id: anlage.json.id }),
    }));
    if (!res.ok || !res.json.id) return { ok: false, grund: res.grund || 'Instagram ohne Kennung' };
    return { ok: true, extern_id: String(res.json.id) };
  },
};

function zugangText(wert) {
  return typeof wert === 'string' ? wert.trim() : '';
}

function youtubeOauth(z) {
  if (!z) return null;
  const refresh_token = zugangText(z.refresh_token);
  const client_id = zugangText(z.client_id);
  const client_secret = zugangText(z.client_secret);
  if (refresh_token && client_id && client_secret) return { refresh_token, client_id, client_secret };
  return null;
}

function youtubeBereit(z) {
  return !!(zugangText(z && z.token) || youtubeOauth(z));
}

function ohneGeheim(text, werte) {
  let s = String(text || '');
  const liste = [];
  for (const w of werte || []) {
    if (typeof w !== 'string' || w.length < 8) continue;
    liste.push(w);
    const kodiert = encodeURIComponent(w);
    if (kodiert !== w && kodiert.length >= 8) liste.push(kodiert);
  }
  liste.sort((a, b) => b.length - a.length);
  for (const w of liste) s = s.split(w).join('[entfernt]');
  s = s.replace(/ya29\.[A-Za-z0-9._~+/-]+/g, '[entfernt]');
  s = s.replace(/1\/\/[A-Za-z0-9._~+/-]+/g, '[entfernt]');
  return s.replace(/\s+/g, ' ').trim().slice(0, 160);
}

function oauthFehlertext(json, status, geheim) {
  let extra = '';
  if (json && typeof json === 'object') {
    const fehler = json.error;
    if (typeof fehler === 'string') extra = fehler;
    else if (fehler && typeof fehler === 'object' && typeof fehler.message === 'string') extra = fehler.message;
    const beschreibung = typeof json.error_description === 'string' ? json.error_description : '';
    if (beschreibung && !extra.includes(beschreibung)) extra = extra ? extra + ' ' + beschreibung : beschreibung;
  }
  const roh = 'HTTP ' + (Number(status) || 0) + (extra ? ': ' + extra : '');
  return ohneGeheim(roh, geheim) || 'YouTube-Anmeldung fehlgeschlagen';
}

function youtubeGrund(grund, fallback, geheim) {
  return ohneGeheim(grund || '', geheim) || fallback;
}

async function youtubeToken(z, io) {
  const oauth = youtubeOauth(z);
  const statisch = zugangText(z && z.token);
  const geheim = [oauth && oauth.refresh_token, oauth && oauth.client_secret, oauth && oauth.client_id, statisch].filter(Boolean);
  if (!oauth) {
    if (!statisch) return { ok: false, grund: 'YouTube ohne Zugang' };
    return { ok: true, token: statisch, geheim };
  }
  try {
    const form = new URLSearchParams({
      grant_type: 'refresh_token',
      refresh_token: oauth.refresh_token,
      client_id: oauth.client_id,
      client_secret: oauth.client_secret,
    });
    const res = await io.sende('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Accept: 'application/json',
      },
      body: form.toString(),
    });
    const gelesen = await antwortLesen(res);
    const access = gelesen.ok && gelesen.json && typeof gelesen.json.access_token === 'string'
      ? gelesen.json.access_token.trim()
      : '';
    if (!access) {
      if (!gelesen.ok) return { ok: false, grund: oauthFehlertext(gelesen.json, res && res.status, geheim) };
      return { ok: false, grund: 'YouTube-Anmeldung fehlgeschlagen' };
    }
    return { ok: true, token: access, geheim: [...geheim, access] };
  } catch {
    return { ok: false, grund: 'YouTube-Anmeldung fehlgeschlagen' };
  }
}

const youtube = {
  code: 'youtube',
  kannSenden: true,
  bereit(z) { return youtubeBereit(z); },
  pruefe(b) {
    const video = (b.medien || []).find((m) => m && (m.art === 'video' || m.pfad || m.url));
    if (!video) return { ok: false, grund: 'YouTube braucht ein Video.' };
    if (!titel(b)) return { ok: false, grund: 'YouTube braucht einen Titel.' };
    return { ok: true };
  },
  async veroeffentlichen(b, z, io) {
    const medium = (b.medien || []).find((m) => m && (m.art === 'video' || m.pfad || m.url));
    const datei = await io.ladeMedium(medium);
    if (!datei || !datei.bytes || !datei.bytes.byteLength) return { ok: false, grund: 'YouTube-Video nicht lesbar' };
    const auth = await youtubeToken(z, io);
    if (!auth.ok) return { ok: false, grund: auth.grund };
    const token = auth.token;
    const geheim = auth.geheim || [];
    const start = await io.sende('https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status', {
      method: 'POST',
      headers: {
        Authorization: 'Bearer ' + token,
        'Content-Type': 'application/json',
        'X-Upload-Content-Type': datei.typ || 'video/mp4',
        'X-Upload-Content-Length': String(datei.bytes.byteLength),
      },
      body: JSON.stringify({
        snippet: { title: titel(b).slice(0, 100), description: text(b).slice(0, 5000) },
        status: { privacyStatus: 'public', selfDeclaredMadeForKids: false },
      }),
    });
    const kopf = await antwortLesen(start);
    const ziel = start.headers && start.headers.get && start.headers.get('location');
    if (!kopf.ok || !ziel || !String(ziel).startsWith('https://')) {
      return { ok: false, grund: youtubeGrund(kopf.grund, 'YouTube ohne Upload-Adresse', geheim) };
    }
    const hoch = await antwortLesen(await io.sende(ziel, {
      method: 'PUT',
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': datei.typ || 'video/mp4' },
      body: datei.bytes,
    }));
    if (!hoch.ok || !hoch.json.id) return { ok: false, grund: youtubeGrund(hoch.grund, 'YouTube ohne Kennung', geheim) };
    return { ok: true, extern_id: String(hoch.json.id) };
  },
};

function bufferBereit(z) {
  return !!(z && z.buffer_profile_id && z.buffer_token);
}

const BUFFER_API = 'https://api.buffer.com';
const BUFFER_UPLOAD = 'https://uploads.buffer.com';
const BUFFER_KANAL = 'query BufferKanal($input: ChannelInput!) { channel(input: $input) { id organizationId service } }';
const BUFFER_KONTO = 'query BufferKonto { account { organizations { id } } }';
const BUFFER_ASSETS = 'query BufferAssets($input: AssetsInput!) { assets(input: $input) { edges { node { id status type } } } }';
const BUFFER_CREATE = `mutation CreatePost($input: CreatePostInput!) {
  createPost(input: $input) {
    __typename
    ... on PostActionSuccess { post { id dueAt status } }
    ... on MutationError { message }
  }
}`;

function bufferOhneGeheim(text, token) {
  let s = String(text || '');
  if (typeof token === 'string' && token.length >= 6) s = s.split(token).join('[entfernt]');
  return s.replace(/\s+/g, ' ').trim().slice(0, 160);
}

function bufferKopf(token, extra) {
  return { Authorization: 'Bearer ' + token, Accept: 'application/json', ...(extra || {}) };
}

async function bufferLesen(res, token) {
  let json = {};
  let roh = '';
  try {
    if (res && typeof res.text === 'function') roh = await res.text();
    else if (res && typeof res.json === 'function') json = await res.json();
  } catch { json = {}; roh = ''; }
  if (roh) {
    try { json = JSON.parse(roh); } catch { json = {}; }
  }
  const status = (res && res.status) || 0;
  if (!res || !res.ok) {
    const extra = bufferOhneGeheim(apiFehlertext(json) || (!json || typeof json !== 'object' ? roh : ''), token);
    return { ok: false, status, grund: 'HTTP ' + status + (extra ? ': ' + extra : ''), json, text: roh };
  }
  return { ok: true, status, json, text: roh };
}

function bufferGraphqlFehler(json, token) {
  if (!json || typeof json !== 'object') return '';
  if (Array.isArray(json.errors) && json.errors.length) {
    const msg = json.errors.map((e) => e && e.message).filter(Boolean).join(' ');
    if (msg) return bufferOhneGeheim(msg, token);
  }
  return '';
}

async function bufferGraphql(io, token, query, variables) {
  const gelesen = await bufferLesen(await io.sende(BUFFER_API, {
    method: 'POST',
    headers: bufferKopf(token, { 'Content-Type': 'application/json' }),
    body: JSON.stringify(variables ? { query, variables } : { query }),
  }), token);
  const gql = bufferGraphqlFehler(gelesen.json, token);
  if (!gelesen.ok) return { ok: false, grund: gelesen.grund, json: gelesen.json };
  if (gql) return { ok: false, grund: gql, json: gelesen.json };
  return { ok: true, json: gelesen.json };
}

function bufferDateiname(medium, url) {
  const kandidaten = [medium && medium.name, medium && medium.pfad, url];
  for (const roh of kandidaten) {
    const teil = String(roh || '').split('?')[0].split('/').pop() || '';
    if (/\.(mp4|mov|m4v|avi|webm)$/i.test(teil)) return teil.slice(0, 120);
  }
  return 'clip.mp4';
}

function bufferPlan(beitrag, jetzt = new Date()) {
  const geplant = beitrag && beitrag.geplant_fuer ? new Date(beitrag.geplant_fuer) : null;
  if (geplant && !Number.isNaN(geplant.getTime()) && geplant.getTime() > jetzt.getTime() + 60 * 1000) {
    return { schedulingType: 'automatic', mode: 'customScheduled', dueAt: geplant.toISOString() };
  }
  return { schedulingType: 'automatic', mode: 'shareNow' };
}

async function bufferOrganisation(io, token, kanalId) {
  const kanal = await bufferGraphql(io, token, BUFFER_KANAL, { input: { id: kanalId } });
  const org = kanal.ok && kanal.json.data && kanal.json.data.channel && kanal.json.data.channel.organizationId;
  if (org) return { ok: true, id: String(org) };
  const konto = await bufferGraphql(io, token, BUFFER_KONTO);
  const liste = konto.ok && konto.json.data && konto.json.data.account && konto.json.data.account.organizations;
  const erste = Array.isArray(liste) && liste[0] && liste[0].id;
  if (erste) return { ok: true, id: String(erste) };
  return { ok: false, grund: kanal.grund || konto.grund || 'Buffer ohne Organisation' };
}

async function bufferAssetStand(io, token, organizationId, assetId) {
  const stand = await bufferGraphql(io, token, BUFFER_ASSETS, {
    input: { organizationId, ids: [assetId] },
  });
  const kanten = stand.ok && stand.json.data && stand.json.data.assets && stand.json.data.assets.edges;
  const knoten = Array.isArray(kanten) && kanten[0] && kanten[0].node;
  if (!stand.ok) return { ok: false, grund: stand.grund };
  if (!knoten) return { ok: false, grund: 'Buffer-Asset nicht gefunden' };
  return { ok: true, status: knoten.status, type: knoten.type, id: knoten.id };
}

async function bufferAssetBereit(io, token, organizationId, assetId) {
  let warte = 5000;
  for (let i = 0; i < 6; i += 1) {
    const stand = await bufferAssetStand(io, token, organizationId, assetId);
    if (!stand.ok) return stand;
    if (stand.status === 'ready') return { ok: true, id: String(stand.id || assetId) };
    if (stand.status === 'failed') return { ok: false, grund: 'Buffer konnte das Video nicht lesen' };
    await pause(io, warte);
    warte = Math.min(warte * 2, 60000);
  }
  return { ok: false, grund: 'Buffer-Video nicht rechtzeitig fertig' };
}

async function bufferUrlHochladen(io, token, organizationId, videoUrl, name) {
  const gelesen = await bufferLesen(await io.sende(BUFFER_UPLOAD + '/uploads/url', {
    method: 'POST',
    headers: bufferKopf(token, { 'Content-Type': 'application/json', Prefer: 'wait=30' }),
    body: JSON.stringify({ url: videoUrl, metadata: { name, organizationId } }),
  }), token);
  const id = gelesen.json && gelesen.json.id;
  if (!id) return { ok: false, status: gelesen.status, grund: gelesen.grund || 'Buffer-Upload ohne Kennung' };
  if (gelesen.json.status === 'ready' || gelesen.status === 200 || gelesen.status === 201) {
    if (gelesen.json.status === 'failed') return { ok: false, grund: 'Buffer konnte das Video nicht lesen' };
    if (gelesen.json.status === 'processing' || gelesen.status === 202) {
      return bufferAssetBereit(io, token, organizationId, String(id));
    }
    return { ok: true, id: String(id) };
  }
  if (gelesen.status === 202 || gelesen.json.status === 'processing') {
    return bufferAssetBereit(io, token, organizationId, String(id));
  }
  return { ok: false, grund: gelesen.grund || 'Buffer-Upload fehlgeschlagen' };
}

async function bufferDateiHochladen(io, token, organizationId, datei, name) {
  if (!datei || !datei.bytes || !datei.bytes.byteLength) return { ok: false, grund: 'TikTok-Video nicht lesbar' };
  if (datei.bytes.byteLength > 100 * 1024 * 1024) {
    return { ok: false, grund: 'Buffer nimmt in einem Schritt höchstens 100 MB. Öffentliche https-Adresse nutzen.' };
  }
  const meta = 'filename ' + Buffer.from(name).toString('base64')
    + ',organizationId ' + Buffer.from(organizationId).toString('base64');
  const gelesen = await bufferLesen(await io.sende(BUFFER_UPLOAD + '/uploads', {
    method: 'POST',
    headers: bufferKopf(token, {
      'Tus-Resumable': '1.0.0',
      'Content-Type': 'application/offset+octet-stream',
      'Upload-Length': String(datei.bytes.byteLength),
      'Upload-Metadata': meta,
    }),
    body: datei.bytes,
  }), token);
  const id = gelesen.json && gelesen.json.id;
  if (!gelesen.ok || !id) return { ok: false, grund: gelesen.grund || 'Buffer-Upload ohne Kennung' };
  if (gelesen.json.status === 'processing') return bufferAssetBereit(io, token, organizationId, String(id));
  if (gelesen.json.status === 'failed') return { ok: false, grund: 'Buffer konnte das Video nicht lesen' };
  return { ok: true, id: String(id) };
}

async function bufferVideoAsset(b, z, io, organizationId) {
  const medium = (b.medien || []).find((m) => m && (m.art === 'video' || m.pfad || m.url));
  const videoUrl = httpsUrl(medium);
  const name = bufferDateiname(medium, videoUrl);
  if (videoUrl) {
    const hoch = await bufferUrlHochladen(io, z.buffer_token, organizationId, videoUrl, name);
    if (hoch.ok) return hoch;
    if (hoch.status && hoch.status !== 422 && hoch.status !== 502) return hoch;
  }
  if (io && typeof io.ladeMedium === 'function' && medium) {
    const datei = await io.ladeMedium(medium);
    return bufferDateiHochladen(io, z.buffer_token, organizationId, datei, name);
  }
  if (!videoUrl) return { ok: false, grund: 'Buffer braucht eine öffentliche https-Adresse des Videos.' };
  return { ok: false, grund: 'Buffer konnte das Video nicht laden' };
}

async function bufferTiktokSenden(b, z, io) {
  const org = await bufferOrganisation(io, z.buffer_token, z.buffer_profile_id);
  if (!org.ok) return { ok: false, grund: org.grund };
  const asset = await bufferVideoAsset(b, z, io, org.id);
  if (!asset.ok) return { ok: false, grund: asset.grund };
  const plan = bufferPlan(b);
  const input = {
    text: text(b) || titel(b, 'TikTok'),
    channelId: z.buffer_profile_id,
    schedulingType: plan.schedulingType,
    mode: plan.mode,
    assets: [{ video: { id: asset.id } }],
  };
  if (plan.dueAt) input.dueAt = plan.dueAt;
  const eigeneTitel = titel(b, '');
  if (eigeneTitel) input.metadata = { tiktok: { title: eigeneTitel.slice(0, 150) } };
  const res = await bufferGraphql(io, z.buffer_token, BUFFER_CREATE, { input });
  const nutz = res.ok && res.json.data && res.json.data.createPost;
  if (!nutz) return { ok: false, grund: res.grund || 'Buffer ohne Antwort' };
  if (nutz.__typename && nutz.__typename !== 'PostActionSuccess') {
    return { ok: false, grund: bufferOhneGeheim(nutz.message || nutz.__typename, z.buffer_token) };
  }
  const id = nutz.post && nutz.post.id;
  if (!id) return { ok: false, grund: bufferOhneGeheim(nutz.message, z.buffer_token) || 'Buffer ohne Kennung' };
  return { ok: true, extern_id: String(id) };
}

const tiktok = {
  code: 'tiktok',
  kannSenden: true,
  bereit(z) { return bufferBereit(z) || !!(z && z.token && z.oeffentlich === true); },
  pruefe(b) {
    const video = (b.medien || []).find((m) => m && (m.art === 'video' || m.pfad || m.url));
    if (!video) return { ok: false, grund: 'TikTok braucht ein Video.' };
    return { ok: true };
  },
  async veroeffentlichen(b, z, io) {
    if (bufferBereit(z)) return bufferTiktokSenden(b, z, io);
    const medium = (b.medien || []).find((m) => m && (m.art === 'video' || m.pfad));
    const datei = await io.ladeMedium(medium);
    if (!datei || !datei.bytes || !datei.bytes.byteLength) return { ok: false, grund: 'TikTok-Video nicht lesbar' };
    const groesse = datei.bytes.byteLength;
    const init = await antwortLesen(await io.sende('https://open.tiktokapis.com/v2/post/publish/video/init/', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + z.token, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        post_info: { title: titel(b, text(b).slice(0, 80)).slice(0, 150), privacy_level: 'PUBLIC_TO_EVERYONE', disable_duet: false, disable_comment: false, disable_stitch: false },
        source_info: { source: 'FILE_UPLOAD', video_size: groesse, chunk_size: groesse, total_chunk_count: 1 },
      }),
    }));
    const daten = init.ok && init.json.data;
    if (!daten || !daten.publish_id || !daten.upload_url || !String(daten.upload_url).startsWith('https://')) {
      return { ok: false, grund: init.grund || 'TikTok ohne Upload' };
    }
    const hoch = await io.sende(daten.upload_url, {
      method: 'PUT',
      headers: {
        'Content-Type': datei.typ || 'video/mp4',
        'Content-Length': String(groesse),
        'Content-Range': `bytes 0-${groesse - 1}/${groesse}`,
      },
      body: datei.bytes,
    });
    if (!hoch.ok && hoch.status !== 201 && hoch.status !== 206) return { ok: false, grund: 'HTTP ' + hoch.status };
    return { ok: true, extern_id: String(daten.publish_id) };
  },
};

const pinterest = {
  code: 'pinterest',
  kannSenden: true,
  bereit(z) { return !!(z && z.token && (z.board_id)); },
  pruefe(b, z) {
    const board = (b.zusatz && b.zusatz.board_id) || (z && z.board_id);
    if (!board) return { ok: false, grund: 'Pinterest braucht eine board_id.' };
    const url = (b.medien || []).map(httpsUrl).find(Boolean);
    if (!url) return { ok: false, grund: 'Pinterest braucht eine öffentliche https-Adresse des Bildes.' };
    return { ok: true };
  },
  async veroeffentlichen(b, z, io) {
    const url = (b.medien || []).map(httpsUrl).find(Boolean);
    const res = await antwortLesen(await io.sende('https://api.pinterest.com/v5/pins', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + z.token, 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({
        board_id: (b.zusatz && b.zusatz.board_id) || z.board_id,
        title: titel(b, 'Pin').slice(0, 100),
        description: text(b).slice(0, 500),
        media_source: { source_type: 'image_url', url },
      }),
    }));
    if (!res.ok || !res.json.id) return { ok: false, grund: res.grund || 'Pinterest ohne Kennung' };
    return { ok: true, extern_id: String(res.json.id) };
  },
};

function nurAufgabe(code, grund) {
  return {
    code,
    kannSenden: false,
    grund,
    bereit() { return false; },
    pruefe() { return { ok: false, grund }; },
    async veroeffentlichen() {
      throw new Error(grund);
    },
  };
}

const resend = {
  code: 'resend',
  kannSenden: true,
  bereit(z) { return !!(z && (z.api_key || z.token) && z.audience_id && z.from); },
  pruefe(b) {
    if (!text(b)) return { ok: false, grund: 'Der Newsletter braucht einen Text.' };
    if (!titel(b)) return { ok: false, grund: 'Der Newsletter braucht einen Betreff.' };
    return { ok: true };
  },
  async veroeffentlichen(b, z, io) {
    const key = z.api_key || z.token;
    const angelegt = await antwortLesen(await io.sende('https://api.resend.com/broadcasts', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({
        name: titel(b).slice(0, 150),
        audience_id: z.audience_id,
        from: z.from,
        subject: titel(b).slice(0, 150),
        html: htmlAusText(text(b)),
      }),
    }));
    const id = angelegt.ok && angelegt.json.id;
    if (!id) return { ok: false, grund: angelegt.grund || 'Resend ohne Broadcast-Kennung' };
    const gesendet = await antwortLesen(await io.sende('https://api.resend.com/broadcasts/' + encodeURIComponent(id) + '/send', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({}),
    }));
    if (!gesendet.ok) return { ok: false, grund: gesendet.grund || 'Resend-Versand fehlgeschlagen' };
    return { ok: true, extern_id: String(id) };
  },
};

const kick = nurAufgabe('kick', 'Kick hat keine Beitrags-Schnittstelle. Der Beitrag wird zur Aufgabe.');
const medium = nurAufgabe('medium', 'Medium hat die Schreib-Schnittstelle abgeschaltet. Der Beitrag wird zur Aufgabe.');
const twitch = nurAufgabe('twitch', 'Twitch hat keine Beitrags-Schnittstelle. Der Beitrag wird zur Aufgabe.');
const manuell = nurAufgabe('manual', 'Keine Schnittstelle. Der Beitrag wird zur Aufgabe.');

const ALLE = [mastodon, bluesky, x, linkedin, reddit, tumblr, hashnode, instagram, youtube, tiktok, pinterest, resend, kick, medium, twitch];
const NACH_CODE = Object.fromEntries(ALLE.map((a) => [a.code, a]));

export function adapterFuer(code) {
  return NACH_CODE[code] || { ...manuell, code: code || 'unbekannt' };
}

export function bekannteCodes() {
  return ALLE.map((a) => a.code);
}

export { oauthSignatur, instagramTrialParams };
