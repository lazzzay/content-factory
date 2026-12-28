/* Publisher, ein Durchgang oder als Dienst. Sendet nur freigegebene, fällige Beiträge,
   und nur wenn der Adapter Zugangsdaten hat. Ohne Datei bleibt alles aus.
   Start: node publisher/lauf.mjs --trocken
          node publisher/lauf.mjs
          node publisher/lauf.mjs --dienst */
import { pathToFileURL } from 'node:url';
import { ladeZugangMitOverlay, persistiereKanalZugang } from './zugang.mjs';
import { anmelden, erstelleDb, ladeMedium } from './db.mjs';
import { lauf, berichtszeile } from './logik.mjs';

function fehlt(name) {
  console.error(name + ' fehlt. Nichts wurde gesendet.');
  process.exitCode = 1;
}

export async function haupt({ env = process.env, argv = process.argv, fetchFn = fetch } = {}) {
  const trocken = argv.includes('--trocken') || env.POSTING_TROCKEN === 'ja';
  const dienst = argv.includes('--dienst');
  if (!env.POSTING_URL) return fehlt('POSTING_URL');
  if (!env.POSTING_ANON_KEY) return fehlt('POSTING_ANON_KEY');
  if (!env.POSTING_EMAIL) return fehlt('POSTING_EMAIL');
  if (!env.POSTING_PASSWORT) return fehlt('POSTING_PASSWORT');
  async function einmal() {
    const zugang = await ladeZugangMitOverlay(env);
    if (zugang.fehler) console.error(zugang.fehler);
    const token = await anmelden({
      basis: env.POSTING_URL,
      anonKey: env.POSTING_ANON_KEY,
      email: env.POSTING_EMAIL,
      passwort: env.POSTING_PASSWORT,
      fetchFn,
    });
    const db = erstelleDb({ basis: env.POSTING_URL, token, anonKey: env.POSTING_ANON_KEY, fetchFn });
    const io = {
      sende: fetchFn,
      ladeMedium: (medium) => ladeMedium(medium, { basis: env.POSTING_URL, token, anonKey: env.POSTING_ANON_KEY, fetchFn }),
      speichereKanalZugang: (schluessel, felder) => persistiereKanalZugang({ env, schluessel, felder }),
    };
    const bericht = await lauf({ db, zugang, trocken, io });
    console.log(berichtszeile(bericht));
    return bericht;
  }

  if (!dienst) return einmal();
  const sekunden = Math.min(3600, Math.max(60, Number(env.POSTING_INTERVALL_S || 300) || 300));
  for (;;) {
    try {
      await einmal();
    } catch (e) {
      const meldung = e && e.message ? e.message : 'Fehler';
      console.error('Lauf fehlgeschlagen: ' + meldung.slice(0, 180));
    }
    await new Promise((r) => setTimeout(r, sekunden * 1000));
  }
}

const istHaupt = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (istHaupt) {
  haupt().catch((e) => {
    console.error('Lauf fehlgeschlagen: ' + String(e && e.message ? e.message : e).slice(0, 180));
    process.exitCode = 1;
  });
}
