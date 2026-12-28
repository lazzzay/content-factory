-- Content Factory, Migration 0016: Content-Übersicht (Reiter „Content“)
-- Einmalig im Supabase SQL-Editor des Projekts your Supabase project ausführen, nach 0011. Idempotent.
-- Danach direkt 0016_selbsttest.sql ausführen.
--
-- Was sich ändert:
--  1. Tabelle content_posts: eine Zeile je geplantem oder veröffentlichtem Post und Kanal (Instagram, TikTok,
--     YouTube, LinkedIn, später mehr). Die Zeilen schreibt nur das Abgleich-Skript auf Brand A' Mac
--     (sync/inhalte-sync.mjs, läuft mit dem technischen Konto the technical account). Die Seite liest nur.
--     Die Tabelle ist eine Kopie zum Anschauen: Geplant wird weiter in den bisherigen Systemen
--     (Instagram-Planer, Server-Planer, YouTube-Warteschlange, Buffer, LinkedIn-Autopilot).
--  2. Wer was darf: Gründer und das technische Konto (the technical account, Skripte und Claude) lesen und schreiben, wie bei den
--     Cockpit-Tabellen (Regel aus 0011). Mitarbeiter sehen die Tabelle nicht.
--  3. Kein Änderungsprotokoll (aenderungen) für diese Tabelle: Der Abgleich läuft alle 15 Minuten und würde das
--     Protokoll mit Statuswechseln fluten. Die Quelle der Wahrheit bleibt in den Poster-Systemen.
--  4. Stand je Quelle steht in der vorhandenen Tabelle sync_status (aus 0004), Schlüssel „inhalte:<quelle>“.
--     Es kommt dafür keine neue Tabelle dazu.
--  5. Kein Realtime: Die Seite lädt beim Öffnen und auf Knopfdruck neu.
--
-- Keine Personendaten: Die Tabelle enthält Captions, Termine, Konten und Links zu eigenen Posts.

begin;

create table if not exists public.content_posts (
  id              bigint generated always as identity primary key,
  quelle          text not null,                       -- instagram-planer, youtube-queue, tiktok-plan, tiktok-entwurf, linkedin-autopilot
  quell_id        text not null,                       -- Schlüssel in der Quelle (Job-ID, Queue-ID)
  kanal           text not null,                       -- instagram, tiktok, youtube, linkedin, …
  konto           text not null default '',
  format          text not null default '',            -- Reel, Trial-Reel, Karussell, Short, Video, Text …
  serie           text not null default '',
  titel           text not null default '',            -- Anfang der Caption oder YouTube-Titel
  geplant_fuer    timestamptz,                         -- null = ohne Termin (zum Beispiel TikTok-Entwurf)
  zeit_roh        text not null default '',            -- Zeit so, wie sie in der Quelle steht
  status          text not null default 'unbekannt',
  status_roh      text not null default '',
  hinweis         text not null default '',
  link            text not null default '',
  aktiv           boolean not null default true,       -- false, wenn der Post nicht mehr in der Quelle steht
  pruef           text not null default '',            -- Prüfsumme, damit der Abgleich nur Geändertes schreibt
  zuletzt_gesehen timestamptz not null default now(),
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  constraint content_posts_quelle_id_key unique (quelle, quell_id),
  constraint content_posts_status_check check (status in
    ('vorbereitet', 'geplant', 'hochgeladen', 'live', 'fehlgeschlagen', 'abgebrochen', 'pausiert', 'verpasst', 'unbekannt'))
);

create index if not exists content_posts_geplant_idx on public.content_posts (geplant_fuer) where aktiv;
create index if not exists content_posts_kanal_idx on public.content_posts (kanal, konto);

comment on table public.content_posts is 'Content-Übersicht: Kopie der Posts aus den Poster-Systemen, geschrieben von sync/inhalte-sync.mjs. Nur anschauen, geplant wird in den Quellen.';

-- updated_at automatisch pflegen (Funktion aus 0001)
drop trigger if exists trg_content_posts_updated_at on public.content_posts;
create trigger trg_content_posts_updated_at before update on public.content_posts
  for each row execute function public.set_updated_at();

-- Zugriff wie bei den Cockpit-Tabellen (0011): Gründer und technisches Konto
alter table public.content_posts enable row level security;
drop policy if exists "crm_mitglieder_content_posts" on public.content_posts;
create policy "crm_mitglieder_content_posts" on public.content_posts for all to authenticated
  using ((select public.ist_mitglied()))
  with check ((select public.ist_mitglied()));

revoke all on public.content_posts from anon;
grant select, insert, update, delete on public.content_posts to authenticated;

-- Selbstprüfung: bricht ab, wenn etwas fehlt
do $pruefung$
begin
  if to_regclass('public.content_posts') is null then raise exception 'FEHLER: content_posts fehlt'; end if;
  if not (select relrowsecurity from pg_class where oid = 'public.content_posts'::regclass) then
    raise exception 'FEHLER: RLS auf content_posts ist aus';
  end if;
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'content_posts') then
    raise exception 'FEHLER: Zugriffsregel auf content_posts fehlt';
  end if;
  if to_regclass('public.sync_status') is null then raise exception 'FEHLER: sync_status fehlt (Migration 0004)'; end if;
end
$pruefung$;

commit;
