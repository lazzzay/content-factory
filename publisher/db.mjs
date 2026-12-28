/* Supabase-REST für den Publisher. Nur das technische Konto, nie der service_role-Schlüssel.
   Fehlertexte enthalten keine Schlüssel und keine Antwortkörper. */

function ende(basis) {
  return String(basis || '').replace(/\/$/, '');
}

async function lese(res) {
  if (!res.ok) {
    const fehler = new Error('HTTP ' + res.status);
    fehler.status = res.status;
    throw fehler;
  }
  if (res.status === 204) return [];
  const text = await res.text();
  if (!text) return [];
  return JSON.parse(text);
}

export function erstelleDb({ basis, token, anonKey, fetchFn }) {
  if (!basis || !token || !anonKey || typeof fetchFn !== 'function') {
    throw new Error('Datenbankzugang unvollständig');
  }
  const rest = ende(basis) + '/rest/v1';
  async function ruf(pfad, { method = 'GET', body, prefer } = {}) {
    const headers = {
      apikey: anonKey,
      Authorization: 'Bearer ' + token,
      Accept: 'application/json',
    };
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    if (prefer) headers.Prefer = prefer;
    const res = await fetchFn(rest + pfad, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return lese(res);
  }

  const spalten = 'id,kanal_id,marke,plattform_code,titel,text,medien,zusatz,geplant_fuer,status,freigabe,ergebnis,extern_id,posting_kanaele!inner(schluessel,anschluss,automatisch,bestaetigt,veroeffentlichung,handle,aktiv)';

  return {
    async faellige(jetztIso) {
      // Nur Kanäle auf „Bereit“. Sonst füllen fällige Beiträge mit Anschluss „Aus“
      // die zehn Plätze und halten bereite Kanäle dauerhaft auf.
      const q = new URLSearchParams({
        select: spalten,
        status: 'eq.freigegeben',
        freigabe: 'eq.freigegeben',
        geplant_fuer: 'lte.' + jetztIso,
        extern_id: 'eq.',
        'posting_kanaele.anschluss': 'eq.bereit',
        order: 'geplant_fuer.asc,id.asc',
        limit: '10',
      });
      const daten = await ruf('/posting_beitraege?' + q.toString());
      return Array.isArray(daten) ? daten : [];
    },
    async wartendAus(jetztIso) {
      const q = new URLSearchParams({
        select: 'id,posting_kanaele!inner(anschluss)',
        status: 'eq.freigegeben',
        freigabe: 'eq.freigegeben',
        geplant_fuer: 'lte.' + jetztIso,
        'posting_kanaele.anschluss': 'neq.bereit',
        limit: '1',
      });
      const res = await fetchFn(rest + '/posting_beitraege?' + q.toString(), {
        headers: {
          apikey: anonKey,
          Authorization: 'Bearer ' + token,
          Accept: 'application/json',
          Prefer: 'count=exact',
        },
      });
      if (!res.ok) return 0;
      const range = res.headers && typeof res.headers.get === 'function' ? res.headers.get('content-range') : '';
      const teil = range && String(range).split('/')[1];
      const n = Number(teil);
      return Number.isFinite(n) ? n : 0;
    },
    async haengende(grenzeIso) {
      const q = new URLSearchParams({
        select: 'id,versuch_am,status',
        status: 'eq.in_arbeit',
        versuch_am: 'lt.' + grenzeIso,
        limit: '10',
      });
      const daten = await ruf('/posting_beitraege?' + q.toString());
      return Array.isArray(daten) ? daten : [];
    },
    async belegen(id) {
      const q = new URLSearchParams({
        id: 'eq.' + id,
        status: 'eq.freigegeben',
        freigabe: 'eq.freigegeben',
      });
      const daten = await ruf('/posting_beitraege?' + q.toString(), {
        method: 'PATCH',
        body: { status: 'in_arbeit' },
        prefer: 'return=representation',
      });
      return Array.isArray(daten) && daten.length === 1;
    },
    async abschliessen(id, felder) {
      const q = new URLSearchParams({ id: 'eq.' + id, status: 'eq.in_arbeit' });
      const daten = await ruf('/posting_beitraege?' + q.toString(), {
        method: 'PATCH',
        body: felder,
        prefer: 'return=representation',
      });
      return Array.isArray(daten) && daten.length === 1;
    },
    async merken(id, ergebnis) {
      const q = new URLSearchParams({
        id: 'eq.' + id,
        status: 'eq.freigegeben',
        ergebnis: 'eq.',
      });
      await ruf('/posting_beitraege?' + q.toString(), {
        method: 'PATCH',
        body: { ergebnis },
        prefer: 'return=minimal',
      });
    },
  };
}

export async function anmelden({ basis, anonKey, email, passwort, fetchFn }) {
  if (!basis || !anonKey || !email || !passwort) throw new Error('Anmeldung unvollständig');
  const res = await fetchFn(ende(basis) + '/auth/v1/token?grant_type=password', {
    method: 'POST',
    headers: { apikey: anonKey, 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ email, password: passwort }),
  });
  if (!res.ok) throw new Error('Anmeldung fehlgeschlagen (HTTP ' + res.status + ')');
  const json = await res.json();
  if (!json || typeof json.access_token !== 'string' || !json.access_token) {
    throw new Error('Anmeldung ohne Token');
  }
  return json.access_token;
}

export async function ladeMedium(medium, { basis, token, anonKey, fetchFn }) {
  if (!medium || typeof fetchFn !== 'function') return null;
  let url = '';
  const headers = {};
  if (typeof medium.url === 'string' && medium.url.startsWith('https://')) {
    url = medium.url;
  } else if (typeof medium.pfad === 'string' && medium.pfad && !medium.pfad.includes('..') && !medium.pfad.includes('://')) {
    url = ende(basis) + '/storage/v1/object/posting-medien/' + medium.pfad.split('/').map(encodeURIComponent).join('/');
    headers.apikey = anonKey;
    headers.Authorization = 'Bearer ' + token;
  } else return null;
  const res = await fetchFn(url, { headers });
  if (!res.ok) return null;
  const puffer = await res.arrayBuffer();
  return {
    bytes: new Uint8Array(puffer),
    typ: (res.headers && res.headers.get && res.headers.get('content-type')) || medium.typ || 'application/octet-stream',
    name: medium.name || 'datei',
  };
}
