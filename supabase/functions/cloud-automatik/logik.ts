// Cloud-Automatik: dieselben Regeln wie cloud-automatik-logik.js.
// Slot-Briefe, Freigabe-Tor, Sprache je Marke. Sendet selbst nichts.

export const SLOT_MARKE = "[SLOT-BRIEF Cloud-Automatik]";
export const TAGE = 7;
export const MAX_BRIEFE = 40;
export const SLOT_STUNDE = "18:00";

export type Kanal = {
  id: number;
  schluessel: string;
  marke: string;
  plattform: string;
  plattform_code: string;
  handle: string;
  veroeffentlichung: string;
  aktiv?: boolean;
  anschluss?: string;
  automatisch?: boolean;
  bestaetigt?: boolean;
};

export type Beitrag = {
  id?: number;
  kanal_id: number;
  geplant_fuer: string;
  status: string;
  freigabe: string;
  titel?: string;
  text?: string;
  medien?: unknown[];
};

const MARKEN: Record<string, { label: string; sprache: "de" | "en"; spracheLabel: string }> = {
  "brand-a": { label: "Brand A", sprache: "de", spracheLabel: "Deutsch" },
  "brand-b": { label: "Brand B", sprache: "de", spracheLabel: "Deutsch" },
  "brand-c": { label: "Brand C", sprache: "en", spracheLabel: "English" },
};

const PLATTFORM: Record<string, string> = {
  instagram: "Instagram", linkedin: "LinkedIn", substack: "Substack", tiktok: "TikTok",
  youtube: "YouTube", bluesky: "Bluesky", pinterest: "Pinterest", mastodon: "Mastodon",
  tumblr: "Tumblr", reddit: "Reddit", xing: "Xing", hashnode: "Hashnode", kick: "Kick",
  podcast: "Podcast", snapchat: "Snapchat", medium: "Medium", twitch: "Twitch", x: "X",
  resend: "Resend-Newsletter",
};

export function markeVon(id: string) {
  return MARKEN[id] || { label: id || "", sprache: "de" as const, spracheLabel: "Deutsch" };
}

export function spracheFuer(marke: string): "de" | "en" {
  return markeVon(marke).sprache;
}

export function berlinTag(iso: string | Date): string {
  const d = iso instanceof Date ? iso : new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Berlin", year: "numeric", month: "2-digit", day: "2-digit",
  }).format(d);
}

export function plusTage(tag: string, n: number): string {
  const [y, m, d] = tag.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + n, 12)).toISOString().slice(0, 10);
}

export function tageAb(heute: string, anzahl = TAGE): string[] {
  return Array.from({ length: anzahl }, (_, i) => plusTage(heute, i));
}

function berlinVersatz(utcMillis: number): number {
  const fmt = new Intl.DateTimeFormat("en-US", {
    timeZone: "Europe/Berlin", hourCycle: "h23",
    year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit",
  });
  const parts: Record<string, string> = {};
  for (const p of fmt.formatToParts(new Date(utcMillis))) {
    if (p.type !== "literal") parts[p.type] = p.value;
  }
  const stunde = parts.hour === "24" ? 0 : Number(parts.hour);
  const alsUtc = Date.UTC(+parts.year, +parts.month - 1, +parts.day, stunde, +parts.minute, +parts.second);
  return alsUtc - utcMillis;
}

export function slotIso(tag: string, uhr = SLOT_STUNDE): string {
  const lokal = `${tag}T${uhr}`;
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(lokal)) return "";
  const [datum, zeit] = lokal.split("T");
  const [y, m, d] = datum.split("-").map(Number);
  const [hh, mm] = zeit.split(":").map(Number);
  const wand = Date.UTC(y, m - 1, d, hh, mm, 0);
  let utc = wand - berlinVersatz(wand);
  utc = wand - berlinVersatz(utc);
  return new Date(utc).toISOString();
}

export function istSlotBrief(beitrag: Beitrag | null | undefined): boolean {
  const text = String(beitrag?.text || "");
  const titel = String(beitrag?.titel || "");
  return text.startsWith(SLOT_MARKE) || titel.startsWith("Slot-Brief ");
}

export function istFertigerBeitrag(beitrag: Beitrag): boolean {
  if (!beitrag || beitrag.status === "abgelehnt") return false;
  if (istSlotBrief(beitrag)) return false;
  const text = String(beitrag.text || "").trim();
  const medien = Array.isArray(beitrag.medien) ? beitrag.medien : [];
  return !!(text || medien.length);
}

export function darfSenden(beitrag: Beitrag, jetzt: Date): { ok: boolean; grund: string } {
  if (!beitrag) return { ok: false, grund: "Beitrag fehlt" };
  if (beitrag.freigabe !== "freigegeben") {
    return { ok: false, grund: "Ohne Freigabe veröffentlicht der Cloud-Lauf nichts" };
  }
  if (beitrag.status !== "freigegeben") {
    return { ok: false, grund: "Nur freigegebene, wartende Beiträge gehen an den Publisher" };
  }
  if (istSlotBrief(beitrag)) return { ok: false, grund: "Slot-Brief ist noch kein fertiger Beitrag" };
  const wenn = new Date(beitrag.geplant_fuer);
  if (Number.isNaN(wenn.getTime()) || wenn > jetzt) return { ok: false, grund: "Noch nicht fällig" };
  return { ok: true, grund: "" };
}

export function formatFuer(kanal: Kanal): string {
  const map: Record<string, string> = {
    instagram: "Reel", tiktok: "TikTok", youtube: "YouTube", linkedin: "LinkedIn",
    substack: "Substack", x: "X",
  };
  return map[kanal.plattform_code] || "";
}

export function briefText(kanal: Kanal, tag: string): string {
  const marke = markeVon(kanal.marke);
  const plattform = PLATTFORM[kanal.plattform_code] || kanal.plattform || "";
  const spracheHinweis = marke.sprache === "en"
    ? "Write the finished post in English. brand-c stays English only."
    : "Fertigen Beitrag auf Deutsch schreiben.";
  return [
    SLOT_MARKE,
    `Marke: ${marke.label} (${kanal.marke})`,
    `Sprache: ${marke.spracheLabel}`,
    `Kanal: ${plattform} ${kanal.handle || ""}`,
    `Format: ${formatFuer(kanal)}`,
    `Tag: ${tag} ${SLOT_STUNDE} Berlin`,
    "",
    spracheHinweis,
    "Leitplanken: Brand A und Brand B auf Deutsch, Brand C auf Englisch.",
    "Das Content-Team ersetzt diesen Platzhalter durch einen fertigen Beitrag.",
    "Nichts geht raus, bevor ein Gründer freigibt.",
  ].join("\n");
}

export function briefZeile(kanal: Kanal, tag: string, hatPipeline: boolean) {
  const zeile: Record<string, unknown> = {
    kanal_id: kanal.id,
    geplant_fuer: slotIso(tag, SLOT_STUNDE),
    titel: `Slot-Brief ${kanal.handle || kanal.id} ${tag}`,
    text: briefText(kanal, tag),
    medien: [],
  };
  if (hatPipeline) {
    zeile.pipeline = "entwurf";
    zeile.format = formatFuer(kanal);
    zeile.sprache = spracheFuer(kanal.marke);
    zeile.qc_notiz = "Cloud-Automatik Slot-Brief. Noch kein fertiger Beitrag.";
  }
  return zeile;
}

export function slotStand(kanal: Kanal, beitraege: Beitrag[], tag: string): string {
  const liste = beitraege.filter((b) => String(b.kanal_id) === String(kanal.id) && berlinTag(b.geplant_fuer) === tag);
  if (liste.some(istFertigerBeitrag)) return "gefuellt";
  if (liste.some((b) => b.status !== "abgelehnt" && istSlotBrief(b))) return "brief";
  if (liste.some((b) => b.status !== "abgelehnt")) return "angefangen";
  return "luecke";
}

export function fehlendeSlots(kanaele: Kanal[], beitraege: Beitrag[], heute: string, max = MAX_BRIEFE) {
  const fehlend: { kanal: Kanal; tag: string }[] = [];
  for (const tag of tageAb(heute, TAGE)) {
    for (const kanal of kanaele.filter((k) => k && k.aktiv !== false)) {
      if (slotStand(kanal, beitraege, tag) === "luecke") fehlend.push({ kanal, tag });
    }
  }
  return { fehlend, anlegen: fehlend.slice(0, max), rest: Math.max(0, fehlend.length - max) };
}

export function gleich(a: string, b: string): boolean {
  const x = new TextEncoder().encode(a), y = new TextEncoder().encode(b);
  let diff = x.length ^ y.length;
  for (let i = 0; i < Math.max(x.length, y.length); i++) diff |= (x[i] ?? 0) ^ (y[i] ?? 0);
  return diff === 0;
}

export function parseZugangJson(roh: string) {
  try {
    const json = JSON.parse(roh);
    const kanaele = json && json.kanaele && typeof json.kanaele === "object" ? json.kanaele as Record<string, Record<string, unknown>> : null;
    if (!kanaele) return { kanaele: {}, fehler: "Zugangsdaten enthalten keine Kanäle. Nichts wird gesendet." };
    return { kanaele, fehler: "" };
  } catch {
    return { kanaele: {}, fehler: "Zugangsdaten sind kein gültiges JSON. Nichts wird gesendet." };
  }
}

export function adapterBereit(code: string, z: Record<string, unknown> | undefined): boolean {
  if (!z) return false;
  if (code === "mastodon") return !!(z.token && typeof z.server === "string" && String(z.server).startsWith("https://"));
  if (code === "bluesky") return !!(z.identifier && z.passwort);
  if (code === "x" || code === "youtube" || code === "reddit") return !!z.token;
  if (code === "linkedin") return !!(z.token && typeof z.autor === "string");
  if (code === "tumblr") return !!(z.api_key && z.api_secret && z.token && z.token_secret && z.blog);
  if (code === "hashnode") return !!(z.token && z.publication_id);
  if (code === "instagram") return !!(z.token && z.ig_user_id);
  if (code === "tiktok") return !!(z.token && z.oeffentlich === true);
  if (code === "pinterest") return !!(z.token && z.board_id);
  return false;
}
