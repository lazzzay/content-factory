/* Supabase-REST für die Cloud-Automatik. Technisches Konto, nie der service_role-Schlüssel. */

function ende(basis) {
  return String(basis || '').replace(/\/$/, '');
}

function fehlertext(status, roh) {
  let extra = '';
  try {
    const json = roh ? JSON.parse(roh) : null;
    const msg = json && (json.message || json.error || json.hint || json.details);
    if (typeof msg === 'string' && msg.trim()) extra = ': ' + msg.trim().slice(0, 160);
  } catch { /* Antwort ohne JSON */ }
  return 'HTTP ' + status + extra;
}

async function lese(res) {
  if (!res.ok) {
    let roh = '';
    try { roh = await res.text(); } catch { roh = ''; }
    const fehler = new Error(fehlertext(res.status, roh));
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
    return { res, daten: await lese(res).catch((e) => { e.antwort = res; throw e; }) };
  }

  return {
    async kanaele() {
      const q = new URLSearchParams({
        select: 'id,schluessel,marke,plattform,plattform_code,handle,veroeffentlichung,aktiv,anschluss,automatisch,bestaetigt',
        aktiv: 'eq.true',
        order: 'id.asc',
      });
      const { daten } = await ruf('/posting_kanaele?' + q.toString());
      return Array.isArray(daten) ? daten : [];
    },
    async beitraege(vonIso) {
      const q = new URLSearchParams({
        select: 'id,kanal_id,marke,plattform_code,geplant_fuer,status,freigabe,titel,text,medien,pipeline',
        geplant_fuer: 'gte.' + vonIso,
        order: 'geplant_fuer.asc',
        limit: '2000',
      });
      try {
        const { daten } = await ruf('/posting_beitraege?' + q.toString());
        return { zeilen: Array.isArray(daten) ? daten : [], hatPipeline: true };
      } catch (e) {
        if (e.status !== 400) throw e;
        q.set('select', 'id,kanal_id,marke,plattform_code,geplant_fuer,status,freigabe,titel,text,medien');
        const { daten } = await ruf('/posting_beitraege?' + q.toString());
        return { zeilen: Array.isArray(daten) ? daten : [], hatPipeline: false };
      }
    },
    async briefAnlegen(zeile) {
      try {
        const { daten } = await ruf('/posting_beitraege', {
          method: 'POST',
          body: zeile,
          prefer: 'return=representation',
        });
        return Array.isArray(daten) ? daten[0] : daten;
      } catch (e) {
        if (e.status !== 400) throw e;
        const schlank = {
          kanal_id: zeile.kanal_id,
          geplant_fuer: zeile.geplant_fuer,
          titel: zeile.titel,
          text: zeile.text,
          medien: zeile.medien || [],
        };
        const { daten } = await ruf('/posting_beitraege', {
          method: 'POST',
          body: schlank,
          prefer: 'return=representation',
        });
        return Array.isArray(daten) ? daten[0] : daten;
      }
    },
    async laufSchreiben(zeile) {
      try {
        const { daten } = await ruf('/cloud_automatik_laeufe', {
          method: 'POST',
          body: zeile,
          prefer: 'return=representation',
        });
        return Array.isArray(daten) ? daten[0] : daten;
      } catch (e) {
        if (e.status === 404 || e.status === 400) return null;
        throw e;
      }
    },
    async haengendeLaeufe(grenzeIso) {
      try {
        const q = new URLSearchParams({
          select: 'id,gestartet_am,status,art',
          status: 'eq.laeuft',
          gestartet_am: 'lt.' + grenzeIso,
          order: 'gestartet_am.asc',
        });
        const { daten } = await ruf('/cloud_automatik_laeufe?' + q.toString());
        return Array.isArray(daten) ? daten : [];
      } catch (e) {
        if (e.status === 404 || e.status === 400 || e.status === 401 || e.status === 403) return [];
        throw e;
      }
    },
    async laufAktualisieren(id, felder) {
      if (!id) return false;
      try {
        const q = new URLSearchParams({ id: 'eq.' + id });
        const { daten } = await ruf('/cloud_automatik_laeufe?' + q.toString(), {
          method: 'PATCH',
          body: felder,
          prefer: 'return=representation',
        });
        return Array.isArray(daten) && daten.length === 1;
      } catch (e) {
        if (e.status === 404 || e.status === 400 || e.status === 401 || e.status === 403 || e.status === 405) return false;
        throw e;
      }
    },
    async slotMerken(zeile) {
      try {
        await ruf('/cloud_automatik_slots?on_conflict=kanal_id,tag', {
          method: 'POST',
          body: zeile,
          prefer: 'resolution=merge-duplicates,return=minimal',
        });
        return true;
      } catch (e) {
        if (e.status === 404 || e.status === 400) return false;
        throw e;
      }
    },
    async stand() {
      try {
        const { daten } = await ruf('/rpc/cloud_automatik_stand', { method: 'POST', body: {} });
        return Number(daten) || 0;
      } catch {
        return 0;
      }
    },
  };
}
