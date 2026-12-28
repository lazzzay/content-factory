-- Content Factory schema for a fresh Supabase project.
-- Safe to run in the SQL editor. Contains no seed posts, leads, or real accounts.

-- >>> bootstrap.sql
-- Content Factory bootstrap: membership, timestamps, sync status.
-- Run this before the numbered migrations, or just run supabase/schema.sql.

create or replace function public.set_updated_at() returns trigger
language plpgsql as $fn$
begin
  new.updated_at = now();
  return new;
end;
$fn$;

create table if not exists public.mitglieder (
  user_id    uuid primary key references auth.users(id) on delete cascade,
  email      text not null unique,
  name       text not null,
  rolle      text not null check (rolle in ('gruender', 'technisch', 'angestellt')),
  aktiv      boolean not null default true,
  created_at timestamptz not null default now()
);

create or replace function public.ist_mitglied(rollen text[] default array['gruender', 'technisch'])
returns boolean
language sql
stable
security definer
set search_path = public
as $fn$
  select exists (
    select 1 from public.mitglieder m
    where m.user_id = auth.uid() and m.aktiv and m.rolle = any (rollen)
  );
$fn$;

revoke all on function public.ist_mitglied(text[]) from public, anon;
grant execute on function public.ist_mitglied(text[]) to authenticated;

alter table public.mitglieder enable row level security;
drop policy if exists mitglieder_lesen on public.mitglieder;
create policy mitglieder_lesen on public.mitglieder
  for select to authenticated
  using ((select public.ist_mitglied()));

create table if not exists public.sync_status (
  quelle     text primary key,
  zuletzt    timestamptz,
  ergebnis   text not null default '',
  updated_at timestamptz not null default now()
);

drop trigger if exists trg_sync_status_updated_at on public.sync_status;
create trigger trg_sync_status_updated_at
  before update on public.sync_status
  for each row execute function public.set_updated_at();

alter table public.sync_status enable row level security;
drop policy if exists sync_status_mitglieder on public.sync_status;
create policy sync_status_mitglieder on public.sync_status
  for all to authenticated
  using ((select public.ist_mitglied()))
  with check ((select public.ist_mitglied()));

revoke all on public.sync_status from anon;
grant select, insert, update, delete on public.sync_status to authenticated;

-- >>> migrations/0016_content.sql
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

-- >>> migrations/0017_content_medien.sql
-- Content Factory, Migration 0017: Content-Seite mit Vorschau, Detail und Verschieben
-- Einmalig im Supabase SQL-Editor des Projekts your Supabase project ausführen, nach 0016. Idempotent.
-- Danach direkt 0017_selbsttest.sql ausführen.
--
-- Was sich ändert:
--  1. content_posts bekommt die volle Caption, ein Vorschaubild, ein Vorschau-Video, die Bilder eines Karussells,
--     die Dauer, den Dateinamen und die Angabe, ob sich der Post verschieben lässt (sonst mit Grund).
--     Die Medien-Spalten füllt nur das Abgleich-Skript auf Brand A' Mac.
--  2. Tabelle content_wuensche: Verschiebe-Wünsche aus der Content-Seite. Die Seite trägt nur den Wunsch ein
--     („Post X auf Zeit Y“). Umgesetzt wird er auf dem Mac, in der Quelle (Instagram-Planer, YouTube-Warteschlange,
--     TikTok-Plan, LinkedIn-Autopilot). Je Post gibt es höchstens einen offenen Wunsch.
--     Die Datenbank prüft: Post ist verschiebbar, neue Zeit liegt in der Zukunft und höchstens 400 Tage voraus.
--  3. Speicher-Bucket content-medien (privat): Vorschaubilder und kleine Vorschau-Videos. Lesen dürfen Gründer und
--     das technische Konto, schreiben nur das technische Konto (Abgleich-Skript). Höchstens 8 MB je Datei,
--     nur JPEG und MP4.
--  4. Wer was darf: wie bei 0016. Mitarbeiter und nicht angemeldete Besucher sehen nichts.
--  5. Kein Änderungsprotokoll, kein Realtime: Die Seite fragt offene Wünsche selbst nach.
--
-- Keine Personendaten: Captions, Termine und Medien eigener Posts.

begin;

-- 1. Neue Spalten an content_posts
alter table public.content_posts add column if not exists caption      text    not null default '';
alter table public.content_posts add column if not exists vorschau     text    not null default '';   -- Pfad im Bucket content-medien
alter table public.content_posts add column if not exists video        text    not null default '';   -- Pfad im Bucket oder öffentliche https-Adresse
alter table public.content_posts add column if not exists bilder       jsonb   not null default '[]'::jsonb; -- Karussell: Pfade oder https-Adressen
alter table public.content_posts add column if not exists dauer_s      numeric;
alter table public.content_posts add column if not exists datei        text    not null default '';   -- Dateiname auf dem Mac, nur zur Orientierung
alter table public.content_posts add column if not exists verschiebbar boolean not null default false;
alter table public.content_posts add column if not exists sperrgrund   text    not null default '';   -- warum nicht verschiebbar

-- 2. Verschiebe-Wünsche
create table if not exists public.content_wuensche (
  id          bigint generated always as identity primary key,
  post_id     bigint not null references public.content_posts(id) on delete cascade,
  neue_zeit   timestamptz not null,
  alte_zeit   timestamptz,
  status      text not null default 'offen' check (status in ('offen', 'erledigt', 'fehler', 'zurueckgenommen')),
  ergebnis    text not null default '',
  von         uuid,
  von_name    text not null default '',
  created_at  timestamptz not null default now(),
  erledigt_am timestamptz
);
-- Je Post höchstens ein offener Wunsch
create unique index if not exists content_wuensche_offen_idx on public.content_wuensche (post_id) where status = 'offen';
create index if not exists content_wuensche_status_idx on public.content_wuensche (status, created_at desc);

comment on table public.content_wuensche is 'Content-Seite: Verschiebe-Wünsche. Umgesetzt werden sie auf Brand A'' Mac von werkzeuge/inhalte-sync, in der jeweiligen Quelle.';

-- Prüfung beim Eintragen und Ändern. Läuft mit den Rechten des Aufrufers (security invoker): Wer den Post nicht
-- sehen darf, kann auch keinen Wunsch dazu eintragen.
create or replace function public.content_wunsch_pruefen() returns trigger
language plpgsql set search_path = public as $fn$
declare p record;
begin
  if tg_op = 'INSERT' then
    select id, aktiv, verschiebbar, sperrgrund, geplant_fuer into p from public.content_posts where id = new.post_id;
    if p.id is null then raise exception 'Post nicht gefunden' using errcode = 'P0001'; end if;
    if not p.aktiv or not p.verschiebbar then
      raise exception 'Dieser Post lässt sich nicht verschieben: %', coalesce(nullif(p.sperrgrund, ''), 'nicht mehr in der Quelle') using errcode = 'P0001';
    end if;
    if new.neue_zeit < now() + interval '5 minutes' then
      raise exception 'Die neue Zeit muss mindestens 5 Minuten in der Zukunft liegen' using errcode = 'P0001';
    end if;
    if new.neue_zeit > now() + interval '400 days' then
      raise exception 'Die neue Zeit liegt zu weit in der Zukunft' using errcode = 'P0001';
    end if;
    new.status := 'offen';
    new.ergebnis := '';
    new.erledigt_am := null;
    new.alte_zeit := p.geplant_fuer;
    new.von := auth.uid();
    new.von_name := coalesce((select m.name from public.mitglieder m where m.user_id = auth.uid()), '');
    new.created_at := now();
  else
    -- Ändern: Post, Zeit und Herkunft bleiben, nur Status und Ergebnis dürfen sich ändern
    new.post_id := old.post_id; new.neue_zeit := old.neue_zeit; new.alte_zeit := old.alte_zeit;
    new.von := old.von; new.von_name := old.von_name; new.created_at := old.created_at;
    if old.status <> 'offen' and new.status = 'offen' then
      raise exception 'Ein abgeschlossener Wunsch lässt sich nicht wieder öffnen' using errcode = 'P0001';
    end if;
    if new.status <> 'offen' and old.status = 'offen' then new.erledigt_am := now(); end if;
  end if;
  return new;
end $fn$;

drop trigger if exists trg_content_wuensche_pruefen on public.content_wuensche;
create trigger trg_content_wuensche_pruefen before insert or update on public.content_wuensche
  for each row execute function public.content_wunsch_pruefen();

alter table public.content_wuensche enable row level security;
drop policy if exists "crm_mitglieder_content_wuensche" on public.content_wuensche;
create policy "crm_mitglieder_content_wuensche" on public.content_wuensche for all to authenticated
  using ((select public.ist_mitglied()))
  with check ((select public.ist_mitglied()));

revoke all on public.content_wuensche from anon;
grant select, insert, update on public.content_wuensche to authenticated;   -- kein Löschen: der Verlauf bleibt

-- 3. Speicher für Vorschaubilder und Vorschau-Videos
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('content-medien', 'content-medien', false, 8388608, array['image/jpeg', 'video/mp4'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "content_medien_lesen" on storage.objects;
create policy "content_medien_lesen" on storage.objects for select to authenticated
  using (bucket_id = 'content-medien'
         and ((select public.ist_mitglied())));

drop policy if exists "content_medien_anlegen" on storage.objects;
create policy "content_medien_anlegen" on storage.objects for insert to authenticated
  with check (bucket_id = 'content-medien' and (select public.ist_mitglied(array['technisch'])));

drop policy if exists "content_medien_aendern" on storage.objects;
create policy "content_medien_aendern" on storage.objects for update to authenticated
  using (bucket_id = 'content-medien' and (select public.ist_mitglied(array['technisch'])))
  with check (bucket_id = 'content-medien' and (select public.ist_mitglied(array['technisch'])));

drop policy if exists "content_medien_loeschen" on storage.objects;
create policy "content_medien_loeschen" on storage.objects for delete to authenticated
  using (bucket_id = 'content-medien' and (select public.ist_mitglied(array['technisch'])));

-- Selbstprüfung: bricht ab, wenn etwas fehlt
do $pruefung$
begin
  if not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'content_posts' and column_name = 'verschiebbar') then
    raise exception 'FEHLER: content_posts.verschiebbar fehlt';
  end if;
  if to_regclass('public.content_wuensche') is null then raise exception 'FEHLER: content_wuensche fehlt'; end if;
  if not (select relrowsecurity from pg_class where oid = 'public.content_wuensche'::regclass) then
    raise exception 'FEHLER: RLS auf content_wuensche ist aus';
  end if;
  if not exists (select 1 from storage.buckets where id = 'content-medien' and not public) then
    raise exception 'FEHLER: Bucket content-medien fehlt oder ist öffentlich';
  end if;
  if (select count(*) from pg_policies where schemaname = 'storage' and tablename = 'objects' and policyname like 'content_medien_%') <> 4 then
    raise exception 'FEHLER: Zugriffsregeln für den Bucket content-medien fehlen';
  end if;
end
$pruefung$;

commit;

-- >>> migrations/0018_content_haertung.sql
-- Content Factory, Migration 0018: Content-Seite härten (Sicherheitsprüfung von PR #55, 07.12.2026)
--
-- ZUERST LESEN, REIHENFOLGE: Erst die neuen Skripte aus werkzeuge/inhalte-sync auf den Mac kopieren (alle *.mjs, auch
-- wuensche.mjs und sperren.mjs), dann diese Migration ausführen. Nie umgekehrt. Bei den früheren Migrationen hieß es
-- meist: erst die Migration, dann der Rest. Hier ist es andersherum.
-- Die neuen Skripte erkennen an content_stand(), ob 0018 läuft, und arbeiten davor wie bisher. Die alten Skripte melden
-- einen Wunsch direkt von offen auf erledigt. Das lehnt die Datenbank ab jetzt ab: Der Post wäre verschoben, der Wunsch
-- bliebe offen, und der Mac versuchte es alle 2 Minuten erneut.
--
-- DANACH GILT: 0016_content.sql und 0017_content_medien.sql nicht mehr ausführen. Beide nennen sich idempotent, drehen
-- diese Härtung aber zurück (alter Trigger ohne feste Statuswechsel, Regeln „for all“ mit der festen Adresse,
-- Löschrecht auf content_posts), und 0017_selbsttest.sql meldet danach trotzdem „ALLE PRUEFUNGEN BESTANDEN“.
-- Falls es doch passiert ist: sofort diese Datei und danach 0018_selbsttest.sql erneut ausführen. Bis dahin meldet
-- content_stand() 17 statt 18, und der Mac setzt Wünsche wie vor 0018 um, ohne sie zu belegen.
--
-- Einmalig im Supabase SQL-Editor des Projekts your Supabase project ausführen, nach 0017. Idempotent.
-- Danach direkt 0018_selbsttest.sql ausführen. Er ersetzt 0017_selbsttest.sql (der endet ab jetzt mit einem Fehler,
-- weil er einen Wunsch direkt von offen auf erledigt meldet). 0016_selbsttest.sql besteht weiter.
--
-- Was sich ändert:
--  1. Neuer Status in_arbeit für Verschiebe-Wünsche. Der Mac belegt einen Wunsch, bevor er ihn umsetzt. Ab dann lässt
--     er sich auf der Seite nicht mehr zurücknehmen. Bisher konnte ein zurückgenommener Wunsch trotzdem umgesetzt werden.
--  2. Feste Statuswechsel, alles andere lehnt die Datenbank ab:
--       offen nach zurueckgenommen              Gründer und technisches Konto
--       offen nach in_arbeit                    nur technisches Konto (der Mac belegt den Wunsch)
--       in_arbeit nach erledigt, fehler, offen  nur technisches Konto (offen: der Planer ist beschäftigt)
--       erledigt nach fehler                    nur technisches Konto (der Planer hat den Termin nachträglich überschrieben)
--       fehler nach zurueckgenommen             Gründer und technisches Konto (Knopf „Verstanden“)
--       offen nach erledigt, fehler             nur technisches Konto und nur, solange content_stand() 17 meldet
--                                               (Härtung beschädigt, der Mac arbeitet dann ohne Belegen, siehe 8.)
--     Das Feld ergebnis schreibt nur das technische Konto. erledigt_am setzt immer die Datenbank.
--     Im SQL-Editor gelten die Wechsel des technischen Kontos, damit sich ein hängender Wunsch abschließen lässt.
--  3. Je Post höchstens ein Wunsch in offen oder in_arbeit (bisher nur offen).
--  4. neue_zeit wird beim Eintragen auf die volle Minute gekürzt. Sekundenbruchteile ergaben in den Planer-Dateien
--     einen unlesbaren Termin, der Post fiel still aus.
--  5. Obergrenze: Ein Konto ohne Rolle gruender (also das technische Konto) trägt höchstens 10 Wünsche in 60 Minuten
--     ein. Zurückgenommene zählen mit.
--  6. Rechte: Wünsche lassen sich nicht löschen, auch nicht über den Post (Fremdschlüssel auf „on delete restrict“,
--     kein DELETE und kein TRUNCATE auf beiden Tabellen). content_posts schreibt nur noch das technische Konto,
--     Gründer lesen. So kann niemand im Browser einen gesperrten Post auf verschiebbar setzen.
--     Je Befehl eine eigene Zugriffsregel statt „for all“. Der SQL-Editor bleibt wie überall außen vor.
--  7. Das technische Konto wird in den Regeln dieser beiden Tabellen und des Buckets content-medien über seine Rolle
--     in mitglieder erkannt, nicht mehr über die feste Adresse. So sperrt aktiv = false dort auch dieses Konto.
--     Access is limited to active members.
--  8. Funktion content_stand() liefert 18, solange diese Härtung intakt ist, sonst 17. Das Skript belegt Wünsche nur
--     bei einem Wert ab 18. Bei 17 oder fehlender Funktion arbeitet es wie vor 0018 und schließt direkt ab. Der
--     Trigger passt dazu: Nur bei 17 nimmt er den direkten Abschluss vom technischen Konto an. So bleibt nach einem
--     versehentlichen 0016 oder 0017 kein Wunsch hängen, bis 0018 erneut gelaufen ist.
--
-- Nicht Teil der Datenbank, aber dazu gehörig: Notbremse über sync_status (quelle = 'inhalte:stopp'), Lauf-Lock und
-- Höchstzahl je Lauf im Skript, see the setup notes in README.md.

begin;

-- 1. Status in_arbeit, je Post höchstens ein laufender Wunsch
alter table public.content_wuensche drop constraint if exists content_wuensche_status_check;
alter table public.content_wuensche add constraint content_wuensche_status_check
  check (status in ('offen', 'in_arbeit', 'erledigt', 'fehler', 'zurueckgenommen'));

drop index if exists public.content_wuensche_offen_idx;
create unique index if not exists content_wuensche_laufend_idx on public.content_wuensche (post_id)
  where status in ('offen', 'in_arbeit');

-- 2. Ein Post mit Wünschen lässt sich nicht löschen: Der Verlauf ginge sonst über die Kaskade mit verloren
do $do$
declare c record;
begin
  for c in select conname from pg_constraint
            where conrelid = 'public.content_wuensche'::regclass and confrelid = 'public.content_posts'::regclass
              and contype = 'f' and confdeltype <> 'r' loop
    execute format('alter table public.content_wuensche drop constraint %I', c.conname);
  end loop;
  if not exists (select 1 from pg_constraint
                  where conrelid = 'public.content_wuensche'::regclass and confrelid = 'public.content_posts'::regclass
                    and contype = 'f') then
    alter table public.content_wuensche add constraint content_wuensche_post_id_fkey
      foreign key (post_id) references public.content_posts(id) on delete restrict;
  end if;
end $do$;

-- 3. Prüfung beim Eintragen und Ändern. Läuft weiter mit den Rechten des Aufrufers (security invoker): Wer den Post
-- nicht sehen darf, kann auch keinen Wunsch dazu eintragen.
create or replace function public.content_wunsch_pruefen() returns trigger
language plpgsql set search_path = public as $fn$
declare
  p        record;
  gruender boolean := public.ist_mitglied(array['gruender']);
  -- Technisches Konto über die Rolle in mitglieder, nicht über die Adresse: aktiv = false sperrt es.
  -- Ohne Anmeldung über die Schnittstelle (SQL-Editor) gelten dieselben Wechsel, damit sich ein hängender Wunsch
  -- von Hand abschließen lässt. Über die Schnittstelle läuft jede Anfrage als anon oder authenticated.
  technik  boolean := public.ist_mitglied(array['technisch'])
                      or (auth.uid() is null and current_user not in ('anon', 'authenticated'));
  erlaubt  boolean;
  n        int;
begin
  if tg_op = 'INSERT' then
    select id, aktiv, verschiebbar, sperrgrund, geplant_fuer into p from public.content_posts where id = new.post_id;
    if p.id is null then raise exception 'Post nicht gefunden' using errcode = 'P0001'; end if;
    if not p.aktiv or not p.verschiebbar then
      raise exception 'Dieser Post lässt sich nicht verschieben: %', coalesce(nullif(p.sperrgrund, ''), 'nicht mehr in der Quelle') using errcode = 'P0001';
    end if;
    -- Volle Minute, in UTC gerechnet, damit die Zeitzone der Sitzung keine Rolle spielt
    new.neue_zeit := date_trunc('minute', new.neue_zeit, 'UTC');
    if new.neue_zeit < now() + interval '5 minutes' then
      raise exception 'Die neue Zeit muss mindestens 5 Minuten in der Zukunft liegen' using errcode = 'P0001';
    end if;
    if new.neue_zeit > now() + interval '400 days' then
      raise exception 'Die neue Zeit liegt zu weit in der Zukunft' using errcode = 'P0001';
    end if;
    -- Obergrenze für Konten ohne Rolle gruender. Die Sperre je Konto verhindert, dass gleichzeitige Anfragen
    -- einzeln unter der Grenze bleiben und zusammen darüber liegen.
    if auth.uid() is not null and not gruender then
      perform pg_advisory_xact_lock(hashtextextended('content_wuensche:' || auth.uid()::text, 0));
      select count(*) into n from public.content_wuensche
       where von = auth.uid() and created_at > now() - interval '60 minutes';
      if n >= 10 then
        raise exception 'Zu viele Verschiebe-Wünsche: Dieses Konto darf höchstens 10 in 60 Minuten eintragen. Mehr nur nach Absprache mit einem Gründer.' using errcode = 'P0001';
      end if;
    end if;
    new.status := 'offen';
    new.ergebnis := '';
    new.erledigt_am := null;
    new.alte_zeit := p.geplant_fuer;
    new.von := auth.uid();
    new.von_name := coalesce((select m.name from public.mitglieder m where m.user_id = auth.uid()), '');
    new.created_at := now();
  else
    -- Ändern: Post, Zeit und Herkunft bleiben, nur Status und Ergebnis dürfen sich ändern
    new.post_id := old.post_id; new.neue_zeit := old.neue_zeit; new.alte_zeit := old.alte_zeit;
    new.von := old.von; new.von_name := old.von_name; new.created_at := old.created_at;
    if new.status is distinct from old.status then
      erlaubt := case
        when old.status = 'offen'     and new.status = 'zurueckgenommen'                then gruender or technik
        when old.status = 'offen'     and new.status = 'in_arbeit'                      then technik
        when old.status = 'in_arbeit' and new.status in ('erledigt', 'fehler', 'offen') then technik
        when old.status = 'erledigt'  and new.status = 'fehler'                         then technik
        when old.status = 'fehler'    and new.status = 'zurueckgenommen'                then gruender or technik
        -- Meldet content_stand() 17 (Härtung beschädigt), arbeitet der Mac wie vor 0018 ohne Belegen und schließt
        -- direkt ab. Das muss dann durchgehen, sonst wäre der Post verschoben und der Wunsch bliebe offen.
        when old.status = 'offen'     and new.status in ('erledigt', 'fehler')          then technik and public.content_stand() < 18
        else false end;
      if not coalesce(erlaubt, false) then
        raise exception 'Dieser Statuswechsel ist nicht erlaubt: % nach %', old.status, new.status using errcode = 'P0001';
      end if;
      -- Den Zeitpunkt setzt immer die Datenbank, nie der Aufrufer
      new.erledigt_am := case when new.status in ('erledigt', 'fehler', 'zurueckgenommen') then now() end;
      -- Das Ergebnis schreibt nur der Mac. Beim Zurücknehmen bleibt stehen, was er zuletzt gemeldet hat.
      if not technik then new.ergebnis := old.ergebnis; end if;
    else
      new.erledigt_am := old.erledigt_am;
      if new.ergebnis is distinct from old.ergebnis and not technik then
        raise exception 'Das Ergebnis eines Wunsches trägt nur das technische Konto ein' using errcode = 'P0001';
      end if;
    end if;
  end if;
  return new;
end $fn$;

drop trigger if exists trg_content_wuensche_pruefen on public.content_wuensche;
create trigger trg_content_wuensche_pruefen before insert or update on public.content_wuensche
  for each row execute function public.content_wunsch_pruefen();

-- 4. Zugriffsregeln und Rechte. Erst alles entziehen, dann gezielt vergeben: Mit den Standardrechten von Supabase
-- hätten anon und authenticated sonst auch DELETE und TRUNCATE.
-- content_wuensche: Gründer und technisches Konto lesen, tragen ein und ändern. Niemand löscht.
alter table public.content_wuensche enable row level security;
drop policy if exists "crm_mitglieder_content_wuensche" on public.content_wuensche;
drop policy if exists "content_wuensche_lesen" on public.content_wuensche;
create policy "content_wuensche_lesen" on public.content_wuensche for select to authenticated
  using ((select public.ist_mitglied(array['gruender', 'technisch'])));
drop policy if exists "content_wuensche_anlegen" on public.content_wuensche;
create policy "content_wuensche_anlegen" on public.content_wuensche for insert to authenticated
  with check ((select public.ist_mitglied(array['gruender', 'technisch'])));
drop policy if exists "content_wuensche_aendern" on public.content_wuensche;
create policy "content_wuensche_aendern" on public.content_wuensche for update to authenticated
  using ((select public.ist_mitglied(array['gruender', 'technisch'])))
  with check ((select public.ist_mitglied(array['gruender', 'technisch'])));

revoke all on public.content_wuensche from public, anon, authenticated;
grant select, insert, update on public.content_wuensche to authenticated;

-- content_posts: Gründer und technisches Konto lesen, nur das technische Konto (Abgleich-Skript) schreibt.
-- Niemand löscht: Das Skript blendet nur aus (aktiv = false).
alter table public.content_posts enable row level security;
drop policy if exists "crm_mitglieder_content_posts" on public.content_posts;
drop policy if exists "content_posts_lesen" on public.content_posts;
create policy "content_posts_lesen" on public.content_posts for select to authenticated
  using ((select public.ist_mitglied(array['gruender', 'technisch'])));
drop policy if exists "content_posts_anlegen" on public.content_posts;
create policy "content_posts_anlegen" on public.content_posts for insert to authenticated
  with check ((select public.ist_mitglied(array['technisch'])));
drop policy if exists "content_posts_aendern" on public.content_posts;
create policy "content_posts_aendern" on public.content_posts for update to authenticated
  using ((select public.ist_mitglied(array['technisch'])))
  with check ((select public.ist_mitglied(array['technisch'])));

revoke all on public.content_posts from public, anon, authenticated;
grant select, insert, update on public.content_posts to authenticated;

-- 5. Bucket content-medien: lesen Gründer und technisches Konto, schreiben nur das technische Konto
drop policy if exists "content_medien_lesen" on storage.objects;
create policy "content_medien_lesen" on storage.objects for select to authenticated
  using (bucket_id = 'content-medien' and (select public.ist_mitglied(array['gruender', 'technisch'])));

drop policy if exists "content_medien_anlegen" on storage.objects;
create policy "content_medien_anlegen" on storage.objects for insert to authenticated
  with check (bucket_id = 'content-medien' and (select public.ist_mitglied(array['technisch'])));

drop policy if exists "content_medien_aendern" on storage.objects;
create policy "content_medien_aendern" on storage.objects for update to authenticated
  using (bucket_id = 'content-medien' and (select public.ist_mitglied(array['technisch'])))
  with check (bucket_id = 'content-medien' and (select public.ist_mitglied(array['technisch'])));

drop policy if exists "content_medien_loeschen" on storage.objects;
create policy "content_medien_loeschen" on storage.objects for delete to authenticated
  using (bucket_id = 'content-medien' and (select public.ist_mitglied(array['technisch'])));

-- 6. Stand der Content-Migrationen. Das Skript fragt ihn per rpc ab und belegt Wünsche nur bei einem Wert ab 18.
-- Fehlt die Funktion, lief 0018 noch nie. 18 heißt: Die Härtung ist intakt. 17 heißt: 0018 lief, aber etwas davon
-- fehlt wieder, zum Beispiel weil 0016 oder 0017 danach noch einmal ausgeführt wurde. Geprüft wird, was diese beiden
-- zurückdrehen und was das Belegen braucht:
--   a. Der Trigger an content_wuensche ist an und ruft eine Prüfung, die in_arbeit kennt (die aus 0017 kennt es nicht).
--   b. Der eindeutige Index für laufende Wünsche (offen oder in_arbeit) ist da.
--   c. RLS ist auf beiden Tabellen an, und keine Regel gilt „for all“ (so legen 0016 und 0017 ihre Regeln an).
--   d. anon und authenticated haben auf beiden Tabellen kein DELETE und kein TRUNCATE.
-- Alles Weitere (Fremdschlüssel, feste Adresse, Bucket, jeder einzelne Wechsel) prüft 0018_selbsttest.sql.
-- Bewusst security invoker, nicht security definer: Die Funktion liest nur Systemkataloge, die jede Rolle lesen darf,
-- und fragt Rechte mit festem Rollennamen ab. Das Ergebnis hängt also nicht vom Aufrufer ab, und Besitzerrechte
-- bräuchte sie für nichts davon. Der search_path ist leer, jeder Name steht mit Schema da. Nach außen geht nur die
-- Zahl, nicht der Grund. Fehlt eine der Tabellen, ergibt jede Abfrage NULL und damit 17, kein Fehler.
create or replace function public.content_stand() returns integer
language sql stable security invoker set search_path = '' as $fn$
  select case when
        exists (select 1 from pg_catalog.pg_trigger t join pg_catalog.pg_proc p on p.oid = t.tgfoid
                 where t.tgrelid = pg_catalog.to_regclass('public.content_wuensche')
                   and t.tgname = 'trg_content_wuensche_pruefen' and not t.tgisinternal and t.tgenabled in ('O', 'A')
                   and p.prosrc like '%in_arbeit%')
    and exists (select 1 from pg_catalog.pg_index i
                 where i.indexrelid = pg_catalog.to_regclass('public.content_wuensche_laufend_idx')
                   and i.indrelid = pg_catalog.to_regclass('public.content_wuensche')
                   and i.indisunique and i.indisvalid
                   and pg_catalog.pg_get_expr(i.indpred, i.indrelid) like '%in_arbeit%')
    and (select count(*) from pg_catalog.pg_class c
          where c.oid in (pg_catalog.to_regclass('public.content_wuensche'), pg_catalog.to_regclass('public.content_posts'))
            and c.relrowsecurity) = 2
    and not exists (select 1 from pg_catalog.pg_policy r
                     where r.polrelid in (pg_catalog.to_regclass('public.content_wuensche'), pg_catalog.to_regclass('public.content_posts'))
                       and r.polcmd = '*')
    and not pg_catalog.has_table_privilege('authenticated'::pg_catalog.name, pg_catalog.to_regclass('public.content_wuensche')::pg_catalog.oid, 'DELETE, TRUNCATE')
    and not pg_catalog.has_table_privilege('authenticated'::pg_catalog.name, pg_catalog.to_regclass('public.content_posts')::pg_catalog.oid, 'DELETE, TRUNCATE')
    and not pg_catalog.has_table_privilege('anon'::pg_catalog.name, pg_catalog.to_regclass('public.content_wuensche')::pg_catalog.oid, 'DELETE, TRUNCATE')
    and not pg_catalog.has_table_privilege('anon'::pg_catalog.name, pg_catalog.to_regclass('public.content_posts')::pg_catalog.oid, 'DELETE, TRUNCATE')
  then 18 else 17 end
$fn$;
revoke all on function public.content_stand() from public, anon;
grant execute on function public.content_stand() to authenticated;

comment on table public.content_wuensche is 'Content-Seite: Verschiebe-Wünsche. Umgesetzt werden sie auf Brand A'' Mac von werkzeuge/inhalte-sync, in der jeweiligen Quelle. Statuswechsel und Obergrenze prüft content_wunsch_pruefen (Migration 0018).';

-- Selbstprüfung: bricht ab, wenn etwas fehlt oder ein Recht zu viel da ist
do $pruefung$
declare t text; r text;
begin
  if not exists (select 1 from pg_constraint where conrelid = 'public.content_wuensche'::regclass and contype = 'c'
                 and pg_get_constraintdef(oid) like '%in_arbeit%') then
    raise exception 'FEHLER: Status in_arbeit fehlt in content_wuensche';
  end if;
  if exists (select 1 from pg_constraint where conrelid = 'public.content_wuensche'::regclass and contype = 'c'
             and pg_get_constraintdef(oid) like '%zurueckgenommen%' and pg_get_constraintdef(oid) not like '%in_arbeit%') then
    raise exception 'FEHLER: Eine alte Statusprüfung auf content_wuensche lässt in_arbeit nicht zu';
  end if;
  if to_regclass('public.content_wuensche_offen_idx') is not null
     or not exists (select 1 from pg_index where indexrelid = to_regclass('public.content_wuensche_laufend_idx') and indisunique) then
    raise exception 'FEHLER: eindeutiger Index für laufende Wünsche fehlt, oder der alte Index ist noch da';
  end if;
  if (select count(*) filter (where confdeltype = 'r') <> 1 or count(*) <> 1 from pg_constraint
       where conrelid = 'public.content_wuensche'::regclass and confrelid = 'public.content_posts'::regclass and contype = 'f') then
    raise exception 'FEHLER: Fremdschlüssel content_wuensche.post_id steht nicht auf „on delete restrict“';
  end if;
  if not exists (select 1 from pg_trigger where tgrelid = 'public.content_wuensche'::regclass and tgname = 'trg_content_wuensche_pruefen' and tgenabled in ('O', 'A')) then
    raise exception 'FEHLER: Trigger trg_content_wuensche_pruefen fehlt oder ist aus';
  end if;

  -- Rechte: anon nichts, authenticated nur lesen, eintragen, ändern
  foreach t in array array['public.content_wuensche', 'public.content_posts'] loop
    if not (select relrowsecurity from pg_class where oid = t::regclass) then
      raise exception 'FEHLER: RLS auf % ist aus', t;
    end if;
    foreach r in array array['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER'] loop
      if has_table_privilege('anon', t, r) then
        raise exception 'FEHLER: anon hat das Recht % auf %', r, t;
      end if;
      if r in ('SELECT', 'INSERT', 'UPDATE') and not has_table_privilege('authenticated', t, r) then
        raise exception 'FEHLER: authenticated fehlt das Recht % auf %', r, t;
      end if;
      if r not in ('SELECT', 'INSERT', 'UPDATE') and has_table_privilege('authenticated', t, r) then
        raise exception 'FEHLER: authenticated hat das Recht % auf %', r, t;
      end if;
    end loop;
  end loop;

  -- Regeln: je Befehl eine, kein „for all“, kein Löschen, keine feste Adresse mehr. Eine fremde Regel auf diesen
  -- Tabellen würde die neuen Grenzen aufweichen (Regeln gelten mit ODER), deshalb bricht die Migration dann ab.
  select string_agg(tablename || '.' || policyname, ', ') into t from pg_policies
   where schemaname = 'public' and tablename in ('content_wuensche', 'content_posts')
     and policyname not in ('content_wuensche_lesen', 'content_wuensche_anlegen', 'content_wuensche_aendern',
                            'content_posts_lesen', 'content_posts_anlegen', 'content_posts_aendern');
  if t is not null then
    raise exception 'FEHLER: Fremde Zugriffsregel auf den Content-Tabellen: %. Erst prüfen und entfernen, dann 0018 erneut ausführen.', t;
  end if;
  if (select count(*) from pg_policies where schemaname = 'public' and tablename in ('content_wuensche', 'content_posts')
       and cmd in ('SELECT', 'INSERT', 'UPDATE')) <> 6 then
    raise exception 'FEHLER: Auf content_wuensche und content_posts fehlt eine der Regeln für lesen, anlegen oder ändern';
  end if;
  if (select count(*) from pg_policies where schemaname = 'storage' and tablename = 'objects' and policyname like 'content_medien_%') <> 4 then
    raise exception 'FEHLER: Zugriffsregeln für den Bucket content-medien fehlen';
  end if;
  if exists (select 1 from pg_policies
              where ((schemaname = 'public' and tablename in ('content_wuensche', 'content_posts'))
                  or (schemaname = 'storage' and tablename = 'objects' and policyname like 'content_medien_%'))
                and coalesce(qual, '') || coalesce(with_check, '') like '%a technical member account%') then
    raise exception 'FEHLER: Eine Regel der Content-Seite fragt noch die feste Adresse des technischen Kontos ab';
  end if;

  -- content_stand: 18, weil oben alles bestanden ist, und nur für angemeldete Konten
  if public.content_stand() is distinct from 18 then
    raise exception 'FEHLER: content_stand() liefert % statt 18, obwohl die Prüfungen davor bestanden sind. Die Funktion und diese Selbstprüfung passen nicht zusammen.', public.content_stand();
  end if;
  if has_function_privilege('anon', 'public.content_stand()', 'EXECUTE')
     or not has_function_privilege('authenticated', 'public.content_stand()', 'EXECUTE') then
    raise exception 'FEHLER: Rechte auf content_stand() stimmen nicht';
  end if;
  -- Die Obergrenze braucht diese Sperrfunktion. Fehlt das Recht, scheiterte sonst jeder Wunsch des technischen Kontos.
  if not has_function_privilege('authenticated', 'pg_catalog.pg_advisory_xact_lock(bigint)', 'EXECUTE') then
    raise exception 'FEHLER: authenticated darf pg_advisory_xact_lock nicht aufrufen';
  end if;
  -- Ohne aktives technisches Konto in mitglieder wäre das Abgleich-Skript ab jetzt ausgesperrt
  if not exists (select 1 from public.mitglieder where rolle = 'technisch' and aktiv) then
    raise exception 'FEHLER: In mitglieder steht kein aktives Konto mit Rolle technisch. Erst a technical member account eintragen oder aktiv setzen (siehe 0011), sonst kann der Mac nichts mehr schreiben.';
  end if;
end
$pruefung$;

-- Schnittstelle neu einlesen lassen, damit rpc/content_stand sofort erreichbar ist
notify pgrst, 'reload schema';

commit;

-- >>> migrations/0023_posting.sql
-- Content Factory, Migration 0023: Posting-Planung für 98 Kanäle
-- Einmalig im Supabase SQL-Editor des Projekts your Supabase project ausführen, nach 0022.
-- Danach direkt 0023_selbsttest.sql ausführen (erwartet „ALLE PRUEFUNGEN BESTANDEN“).
-- Diese Datei ändert content_posts, content_wuensche und den Mac-Abgleich nicht.
-- Der Publisher und die Oberfläche dürfen erst nach diesem Lauf schreiben.
--
-- Was sich ändert:
--  1. posting_kanaele: die 98 aktiven Konten (Brand A, brand-b, brand-c). Die fünf inaktiven Konten
--     werden nicht angelegt. Anschluss startet auf „aus“, nichts postet von allein.
--  2. posting_beitraege: geplante Beiträge mit Marke, Kanal, Termin, Status, Freigabe, Text, Medien.
--     Ein Insert ist immer ein Entwurf. Freigeben können nur Gründer. Ohne Freigabe bleibt der
--     Status entwurf, der Publisher darf ihn nicht anfassen.
--  3. Ist der Kanal official_api, automatisch und bestätigt, wird der Beitrag „freigegeben“ und
--     wartet auf den Publisher. Sonst wird er „manuell“ und es entsteht eine Aufgabe zum Kopieren.
--  4. posting_aufgaben: Text und Medien der Beiträge, die von Hand rausgehen.
--  5. Bucket posting-medien, privat. Gründer laden hoch, Gründer und das technische Konto lesen.
--     Keine Zugangsdaten in diesen Tabellen.
--
-- Idempotent: ein zweiter Lauf legt keine zweiten Kanäle an und setzt Anschluss, Automatik und
-- Bestätigung nicht zurück.

begin;

create or replace function public.posting_ergebnis_sauber(t text) returns text
language sql immutable set search_path = public as $$
  select left(regexp_replace(regexp_replace(coalesce(t, ''), 'bearer\s+\S+', 'Bearer [entfernt]', 'gi'),
    '(token|passwort|secret|api_key)\s*[:=]\s*\S+', '\1 [entfernt]', 'gi'), 400);
$$;

create or replace function public.posting_medien_pruefen(m jsonb) returns jsonb
language plpgsql stable set search_path = public as $fn$
declare e jsonb; art text; pfad text; url text;
begin
  if m is null or m = 'null'::jsonb then return '[]'::jsonb; end if;
  if jsonb_typeof(m) <> 'array' then
    raise exception 'Medien müssen eine Liste sein' using errcode = 'P0001';
  end if;
  if jsonb_array_length(m) > 10 then
    raise exception 'Höchstens 10 Medien' using errcode = 'P0001';
  end if;
  for e in select value from jsonb_array_elements(m) loop
    if jsonb_typeof(e) <> 'object' then
      raise exception 'Medium ist kein Objekt' using errcode = 'P0001';
    end if;
    art := coalesce(e ->> 'art', '');
    if art not in ('bild', 'video', 'link') then
      raise exception 'Unbekannte Medienart' using errcode = 'P0001';
    end if;
    pfad := coalesce(e ->> 'pfad', '');
    url := coalesce(e ->> 'url', '');
    if art = 'link' then
      if url !~ '^https://' or char_length(url) > 500 then
        raise exception 'Links nur als https' using errcode = 'P0001';
      end if;
    else
      if pfad = '' or pfad ~ '\.\.' or pfad ~ '^/' or position('://' in pfad) > 0 or char_length(pfad) > 300 then
        raise exception 'Ungültiger Medienpfad' using errcode = 'P0001';
      end if;
      if url <> '' and (url !~ '^https://' or char_length(url) > 500) then
        raise exception 'Medien-Links nur als https' using errcode = 'P0001';
      end if;
    end if;
  end loop;
  return m;
end $fn$;

create or replace function public.posting_zusatz_pruefen(z jsonb) returns jsonb
language plpgsql stable set search_path = public as $fn$
declare k text; v text; n int := 0; erlaubt text[] := array['subreddit', 'board_id', 'publication_id', 'privacy'];
begin
  if z is null or z = 'null'::jsonb then return '{}'::jsonb; end if;
  if jsonb_typeof(z) <> 'object' then
    raise exception 'Zusatz muss ein Objekt sein' using errcode = 'P0001';
  end if;
  if z ?| array['token', 'passwort', 'secret', 'api_key', 'authorization', 'bearer', 'service_role'] then
    raise exception 'In den Zusatz gehören keine Zugangsdaten' using errcode = 'P0001';
  end if;
  for k in select jsonb_object_keys(z) loop
    n := n + 1;
    if n > 8 then raise exception 'Zu viele Zusatzfelder' using errcode = 'P0001'; end if;
    if not (k = any (erlaubt)) then
      raise exception 'Unbekanntes Zusatzfeld' using errcode = 'P0001';
    end if;
    if jsonb_typeof(z -> k) <> 'string' then
      raise exception 'Zusatzfelder sind Text' using errcode = 'P0001';
    end if;
    v := z ->> k;
    if char_length(v) > 120 or v ~ '[[:cntrl:]]' then
      raise exception 'Zusatzfeld ist zu lang' using errcode = 'P0001';
    end if;
  end loop;
  return z;
end $fn$;

create table if not exists public.posting_kanaele (
  id                 bigint generated always as identity primary key,
  schluessel         text not null unique,
  marke              text not null check (marke ~ '^[a-z0-9][a-z0-9-]{0,38}$'),
  plattform          text not null,
  plattform_code     text not null check (plattform_code in (
    'instagram', 'linkedin', 'substack', 'tiktok', 'youtube', 'bluesky', 'pinterest', 'mastodon',
    'tumblr', 'reddit', 'xing', 'hashnode', 'kick', 'podcast', 'snapchat', 'medium', 'twitch', 'x')),
  handle             text not null,
  url                text not null default '',
  quelle             text not null default '',
  veroeffentlichung  text not null check (veroeffentlichung in ('official_api', 'official_api_limited', 'manual')),
  hinweis            text not null default '',
  aktiv              boolean not null default true,
  anschluss          text not null default 'aus' check (anschluss in ('aus', 'bereit')),
  automatisch        boolean not null default false,
  bestaetigt         boolean not null default true,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  constraint posting_kanaele_auto_check check (
    (veroeffentlichung = 'official_api' or (automatisch = false and anschluss = 'aus'))
    and (bestaetigt or automatisch = false))
);

create index if not exists posting_kanaele_marke_idx on public.posting_kanaele (marke, plattform_code);

create table if not exists public.posting_beitraege (
  id               bigint generated always as identity primary key,
  kanal_id         bigint not null references public.posting_kanaele(id) on delete restrict,
  marke            text not null,
  plattform_code   text not null,
  geplant_fuer     timestamptz not null,
  status           text not null default 'entwurf' check (status in (
    'entwurf', 'freigegeben', 'in_arbeit', 'veroeffentlicht', 'fehlgeschlagen', 'manuell', 'abgelehnt')),
  freigabe         text not null default 'offen' check (freigabe in ('offen', 'freigegeben', 'abgelehnt')),
  freigegeben_am   timestamptz,
  freigegeben_von  uuid,
  titel            text not null default '',
  text             text not null default '',
  medien           jsonb not null default '[]'::jsonb,
  zusatz           jsonb not null default '{}'::jsonb,
  ergebnis         text not null default '',
  extern_id        text not null default '',
  versuch_am       timestamptz,
  von              uuid,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  constraint posting_beitraege_freigabe_status_check check (
    (freigabe = 'offen' and status = 'entwurf')
    or (freigabe = 'abgelehnt' and status = 'abgelehnt')
    or (freigabe = 'freigegeben' and status in ('freigegeben', 'in_arbeit', 'veroeffentlicht', 'fehlgeschlagen', 'manuell')))
);

create index if not exists posting_beitraege_faellig_idx on public.posting_beitraege (geplant_fuer)
  where status = 'freigegeben';
create index if not exists posting_beitraege_kanal_idx on public.posting_beitraege (kanal_id, geplant_fuer desc);

create table if not exists public.posting_aufgaben (
  id            bigint generated always as identity primary key,
  beitrag_id    bigint not null unique references public.posting_beitraege(id) on delete restrict,
  status        text not null default 'offen' check (status in ('offen', 'erledigt')),
  titel         text not null default '',
  text          text not null default '',
  medien        jsonb not null default '[]'::jsonb,
  geplant_fuer  timestamptz,
  erledigt_am   timestamptz,
  erledigt_von  uuid,
  notiz         text not null default '',
  created_at    timestamptz not null default now()
);

create index if not exists posting_aufgaben_offen_idx on public.posting_aufgaben (geplant_fuer) where status = 'offen';

comment on table public.posting_kanaele is 'Posting: Kanäle der drei Marken. Anschluss aus, bis Zugangsdaten liegen und ein Gründer auf Bereit stellt.';
comment on table public.posting_beitraege is 'Posting: geplante Beiträge. Nichts wird veröffentlicht, bevor freigabe = freigegeben ist.';
comment on table public.posting_aufgaben is 'Posting: Beiträge ohne automatische Schnittstelle, Text und Medien zum Kopieren.';

drop trigger if exists trg_posting_kanaele_updated_at on public.posting_kanaele;
create trigger trg_posting_kanaele_updated_at before update on public.posting_kanaele
  for each row execute function public.set_updated_at();
drop trigger if exists trg_posting_beitraege_updated_at on public.posting_beitraege;
create trigger trg_posting_beitraege_updated_at before update on public.posting_beitraege
  for each row execute function public.set_updated_at();

create or replace function public.posting_kanal_pruefen() returns trigger
language plpgsql set search_path = public as $fn$
declare
  editor boolean := auth.uid() is null and current_user in ('postgres', 'supabase_admin');
begin
  if tg_op = 'INSERT' then
    if editor then return new; end if;
    if not public.ist_mitglied(array['gruender']) then
      raise exception 'Kanäle ändern nur Gründer' using errcode = '42501';
    end if;
    return new;
  end if;
  if editor then return new; end if;
  if not public.ist_mitglied(array['gruender']) then
    raise exception 'Kanäle ändern nur Gründer' using errcode = '42501';
  end if;
  new.schluessel := old.schluessel;
  new.marke := old.marke;
  new.plattform := old.plattform;
  new.plattform_code := old.plattform_code;
  new.handle := old.handle;
  new.url := old.url;
  new.quelle := old.quelle;
  new.veroeffentlichung := old.veroeffentlichung;
  new.hinweis := old.hinweis;
  new.aktiv := old.aktiv;
  new.created_at := old.created_at;
  if old.veroeffentlichung <> 'official_api' then
    if new.anschluss is distinct from 'aus' or coalesce(new.automatisch, false) then
      raise exception 'Dieser Kanal hat keine automatische Schnittstelle' using errcode = 'P0001';
    end if;
    new.anschluss := 'aus';
    new.automatisch := false;
  end if;
  if new.anschluss not in ('aus', 'bereit') then
    raise exception 'Anschluss ist aus oder bereit' using errcode = 'P0001';
  end if;
  if not coalesce(new.bestaetigt, false) then
    new.automatisch := false;
  end if;
  if new.automatisch and not new.bestaetigt then
    raise exception 'Erst das Konto bestätigen, danach automatisch posten' using errcode = 'P0001';
  end if;
  return new;
end $fn$;

drop trigger if exists trg_posting_kanaele_pruefen on public.posting_kanaele;
create trigger trg_posting_kanaele_pruefen before insert or update on public.posting_kanaele
  for each row execute function public.posting_kanal_pruefen();

create or replace function public.posting_beitrag_pruefen() returns trigger
language plpgsql set search_path = public as $fn$
declare
  k record;
  eingabe_extern text;
  gruender boolean := public.ist_mitglied(array['gruender']);
  technik boolean := public.ist_mitglied(array['technisch']);
  editor boolean := auth.uid() is null and current_user in ('postgres', 'supabase_admin');
begin
  if tg_op = 'INSERT' then
    if not gruender and not editor then
      raise exception 'Beiträge legen nur Gründer an' using errcode = '42501';
    end if;
    select * into k from public.posting_kanaele where id = new.kanal_id and aktiv;
    if k.id is null then
      raise exception 'Kanal nicht gefunden oder nicht aktiv' using errcode = 'P0001';
    end if;
    if new.geplant_fuer is null or new.geplant_fuer > now() + interval '400 days' then
      raise exception 'Der Termin fehlt oder liegt zu weit in der Zukunft' using errcode = 'P0001';
    end if;
    new.marke := k.marke;
    new.plattform_code := k.plattform_code;
    new.status := 'entwurf';
    new.freigabe := 'offen';
    new.freigegeben_am := null;
    new.freigegeben_von := null;
    new.ergebnis := '';
    new.extern_id := '';
    new.versuch_am := null;
    new.von := auth.uid();
    new.titel := left(btrim(coalesce(new.titel, '')), 300);
    new.text := left(coalesce(new.text, ''), 10000);
    new.medien := public.posting_medien_pruefen(coalesce(new.medien, '[]'::jsonb));
    new.zusatz := public.posting_zusatz_pruefen(coalesce(new.zusatz, '{}'::jsonb));
    return new;
  end if;

  if editor then
    new.ergebnis := public.posting_ergebnis_sauber(new.ergebnis);
    return new;
  end if;
  if old.status = 'veroeffentlicht' then
    raise exception 'Ein veröffentlichter Beitrag lässt sich nicht mehr ändern' using errcode = 'P0001';
  end if;

  if technik and not gruender then
    new.kanal_id := old.kanal_id;
    new.marke := old.marke;
    new.plattform_code := old.plattform_code;
    new.geplant_fuer := old.geplant_fuer;
    new.freigabe := old.freigabe;
    new.freigegeben_am := old.freigegeben_am;
    new.freigegeben_von := old.freigegeben_von;
    new.titel := old.titel;
    new.text := old.text;
    new.medien := old.medien;
    new.zusatz := old.zusatz;
    new.von := old.von;
    new.created_at := old.created_at;
    if old.freigabe <> 'freigegeben' then
      raise exception 'Ohne Freigabe veröffentlicht der Publisher nichts' using errcode = 'P0001';
    end if;
    if not (
      (old.status = 'freigegeben' and new.status in ('in_arbeit', 'freigegeben'))
      or (old.status = 'in_arbeit' and new.status in ('veroeffentlicht', 'fehlgeschlagen', 'freigegeben'))
    ) then
      raise exception 'Dieser Statuswechsel ist für den Publisher nicht erlaubt' using errcode = 'P0001';
    end if;
    if new.status = 'veroeffentlicht' and (old.status <> 'in_arbeit' or btrim(coalesce(new.extern_id, '')) = '') then
      raise exception 'Veröffentlicht wird nur mit Kennung und aus der Arbeit' using errcode = 'P0001';
    end if;
    if old.status = 'freigegeben' and new.status = 'in_arbeit' then
      new.versuch_am := now();
    else
      new.versuch_am := old.versuch_am;
    end if;
    if new.status <> 'veroeffentlicht' then
      new.extern_id := old.extern_id;
    else
      new.extern_id := left(btrim(new.extern_id), 200);
    end if;
    new.ergebnis := public.posting_ergebnis_sauber(new.ergebnis);
    return new;
  end if;

  if not gruender then
    raise exception 'Beiträge ändern nur Gründer' using errcode = '42501';
  end if;
  if old.status = 'in_arbeit' then
    raise exception 'Der Publisher arbeitet gerade an diesem Beitrag' using errcode = 'P0001';
  end if;

  eingabe_extern := new.extern_id;
  new.von := old.von;
  new.created_at := old.created_at;
  new.extern_id := old.extern_id;
  new.versuch_am := old.versuch_am;

  if old.status in ('entwurf', 'abgelehnt', 'fehlgeschlagen') then
    if new.kanal_id is distinct from old.kanal_id then
      select * into k from public.posting_kanaele where id = new.kanal_id and aktiv;
      if k.id is null then
        raise exception 'Kanal nicht gefunden oder nicht aktiv' using errcode = 'P0001';
      end if;
      new.marke := k.marke;
      new.plattform_code := k.plattform_code;
    else
      new.marke := old.marke;
      new.plattform_code := old.plattform_code;
    end if;
    if new.geplant_fuer is null or new.geplant_fuer > now() + interval '400 days' then
      raise exception 'Der Termin fehlt oder liegt zu weit in der Zukunft' using errcode = 'P0001';
    end if;
    new.titel := left(btrim(coalesce(new.titel, '')), 300);
    new.text := left(coalesce(new.text, ''), 10000);
    new.medien := public.posting_medien_pruefen(coalesce(new.medien, '[]'::jsonb));
    new.zusatz := public.posting_zusatz_pruefen(coalesce(new.zusatz, '{}'::jsonb));
  else
    new.kanal_id := old.kanal_id;
    new.marke := old.marke;
    new.plattform_code := old.plattform_code;
    new.geplant_fuer := old.geplant_fuer;
    new.titel := old.titel;
    new.text := old.text;
    new.medien := old.medien;
    new.zusatz := old.zusatz;
  end if;

  -- Gleiche Regel wie gehtAnPublisher in posting-logik.js: official_api, automatisch, bestätigt, aktiv.
  if new.freigabe = 'freigegeben' and old.freigabe is distinct from 'freigegeben' then
    if old.status not in ('entwurf', 'abgelehnt', 'fehlgeschlagen') then
      raise exception 'So lässt sich der Beitrag nicht freigeben' using errcode = 'P0001';
    end if;
    if btrim(new.text) = '' and jsonb_array_length(new.medien) = 0 then
      raise exception 'Zum Freigeben braucht es einen Text oder ein Medium' using errcode = 'P0001';
    end if;
    select * into k from public.posting_kanaele where id = new.kanal_id;
    new.freigegeben_am := now();
    new.freigegeben_von := auth.uid();
    if k.veroeffentlichung = 'official_api' and k.automatisch and k.bestaetigt and k.aktiv then
      new.status := 'freigegeben';
    else
      new.status := 'manuell';
    end if;
  elsif new.freigabe = 'abgelehnt' and old.freigabe is distinct from 'abgelehnt' then
    if old.status in ('in_arbeit', 'veroeffentlicht') then
      raise exception 'Diesen Beitrag kann man nicht mehr ablehnen' using errcode = 'P0001';
    end if;
    new.status := 'abgelehnt';
    new.freigegeben_am := null;
    new.freigegeben_von := null;
  elsif new.freigabe = 'offen' and old.freigabe is distinct from 'offen' then
    if old.status not in ('abgelehnt', 'fehlgeschlagen', 'entwurf') then
      raise exception 'Zurück in den Entwurf geht nur vor dem Posten' using errcode = 'P0001';
    end if;
    new.status := 'entwurf';
    new.freigegeben_am := null;
    new.freigegeben_von := null;
  elsif old.status = 'fehlgeschlagen' and new.status = 'freigegeben' and old.freigabe = 'freigegeben' then
    select * into k from public.posting_kanaele where id = new.kanal_id;
    if k.veroeffentlichung = 'official_api' and k.automatisch and k.bestaetigt and k.aktiv then
      new.status := 'freigegeben';
    else
      new.status := 'manuell';
    end if;
    new.freigabe := 'freigegeben';
    new.freigegeben_am := old.freigegeben_am;
    new.freigegeben_von := old.freigegeben_von;
    new.ergebnis := '';
  elsif old.status in ('manuell', 'fehlgeschlagen', 'freigegeben') and new.status = 'manuell' and old.freigabe = 'freigegeben' then
    new.status := 'manuell';
    new.freigabe := 'freigegeben';
    new.freigegeben_am := old.freigegeben_am;
    new.freigegeben_von := old.freigegeben_von;
  elsif old.status in ('manuell', 'fehlgeschlagen', 'freigegeben') and new.status = 'veroeffentlicht' and old.freigabe = 'freigegeben' then
    new.status := 'veroeffentlicht';
    new.freigabe := 'freigegeben';
    if btrim(coalesce(eingabe_extern, '')) <> '' then
      new.extern_id := left(btrim(eingabe_extern), 200);
    end if;
    if btrim(coalesce(new.ergebnis, '')) = '' then
      new.ergebnis := 'Von Hand als veröffentlicht markiert.';
    end if;
  else
    new.status := old.status;
    new.freigabe := old.freigabe;
    new.freigegeben_am := old.freigegeben_am;
    new.freigegeben_von := old.freigegeben_von;
  end if;

  new.ergebnis := public.posting_ergebnis_sauber(new.ergebnis);
  return new;
end $fn$;

drop trigger if exists trg_posting_beitraege_pruefen on public.posting_beitraege;
create trigger trg_posting_beitraege_pruefen before insert or update on public.posting_beitraege
  for each row execute function public.posting_beitrag_pruefen();

create or replace function public.posting_aufgabe_danach() returns trigger
language plpgsql set search_path = public as $fn$
begin
  if new.status = 'manuell' and (tg_op = 'INSERT' or old.status is distinct from 'manuell') then
    insert into public.posting_aufgaben (beitrag_id, status, titel, text, medien, geplant_fuer)
    values (new.id, 'offen', new.titel, new.text, new.medien, new.geplant_fuer)
    on conflict (beitrag_id) do update set
      titel = excluded.titel,
      text = excluded.text,
      medien = excluded.medien,
      geplant_fuer = excluded.geplant_fuer
    where posting_aufgaben.status = 'offen';
  end if;
  return null;
end $fn$;

drop trigger if exists trg_posting_aufgabe_danach on public.posting_beitraege;
create trigger trg_posting_aufgabe_danach after insert or update on public.posting_beitraege
  for each row execute function public.posting_aufgabe_danach();

create or replace function public.posting_aufgabe_pruefen() returns trigger
language plpgsql set search_path = public as $fn$
declare b record;
  editor boolean := auth.uid() is null and current_user in ('postgres', 'supabase_admin');
begin
  if tg_op = 'INSERT' then
    select id, status, freigabe, titel, text, medien, geplant_fuer into b
      from public.posting_beitraege where id = new.beitrag_id;
    if b.id is null or b.status <> 'manuell' or b.freigabe <> 'freigegeben' then
      raise exception 'Eine Aufgabe gibt es nur zu einem freigegebenen Beitrag von Hand' using errcode = 'P0001';
    end if;
    new.status := 'offen';
    new.titel := b.titel;
    new.text := b.text;
    new.medien := b.medien;
    new.geplant_fuer := b.geplant_fuer;
    new.erledigt_am := null;
    new.erledigt_von := null;
    new.notiz := left(coalesce(new.notiz, ''), 500);
    return new;
  end if;
  if editor then return new; end if;
  if not public.ist_mitglied(array['gruender']) then
    raise exception 'Aufgaben schließen nur Gründer' using errcode = '42501';
  end if;
  new.beitrag_id := old.beitrag_id;
  new.titel := old.titel;
  new.text := old.text;
  new.medien := old.medien;
  new.geplant_fuer := old.geplant_fuer;
  new.created_at := old.created_at;
  if old.status = 'offen' and new.status = 'erledigt' then
    new.erledigt_am := now();
    new.erledigt_von := auth.uid();
  elsif old.status = 'erledigt' and new.status = 'offen' then
    new.erledigt_am := null;
    new.erledigt_von := null;
  else
    new.status := old.status;
    new.erledigt_am := old.erledigt_am;
    new.erledigt_von := old.erledigt_von;
  end if;
  new.notiz := left(coalesce(new.notiz, ''), 500);
  return new;
end $fn$;

drop trigger if exists trg_posting_aufgaben_pruefen on public.posting_aufgaben;
create trigger trg_posting_aufgaben_pruefen before insert or update on public.posting_aufgaben
  for each row execute function public.posting_aufgabe_pruefen();

alter table public.posting_kanaele enable row level security;
alter table public.posting_beitraege enable row level security;
alter table public.posting_aufgaben enable row level security;

drop policy if exists posting_kanaele_lesen on public.posting_kanaele;
create policy posting_kanaele_lesen on public.posting_kanaele for select to authenticated
  using ((select public.ist_mitglied()));
drop policy if exists posting_kanaele_aendern on public.posting_kanaele;
create policy posting_kanaele_aendern on public.posting_kanaele for update to authenticated
  using ((select public.ist_mitglied(array['gruender'])))
  with check ((select public.ist_mitglied(array['gruender'])));

drop policy if exists posting_beitraege_lesen on public.posting_beitraege;
create policy posting_beitraege_lesen on public.posting_beitraege for select to authenticated
  using ((select public.ist_mitglied()));
drop policy if exists posting_beitraege_anlegen on public.posting_beitraege;
create policy posting_beitraege_anlegen on public.posting_beitraege for insert to authenticated
  with check ((select public.ist_mitglied(array['gruender'])));
drop policy if exists posting_beitraege_aendern on public.posting_beitraege;
create policy posting_beitraege_aendern on public.posting_beitraege for update to authenticated
  using ((select public.ist_mitglied()))
  with check ((select public.ist_mitglied()));
drop policy if exists posting_beitraege_loeschen on public.posting_beitraege;
create policy posting_beitraege_loeschen on public.posting_beitraege for delete to authenticated
  using ((select public.ist_mitglied(array['gruender'])) and status = 'entwurf');

drop policy if exists posting_aufgaben_lesen on public.posting_aufgaben;
create policy posting_aufgaben_lesen on public.posting_aufgaben for select to authenticated
  using ((select public.ist_mitglied()));
drop policy if exists posting_aufgaben_anlegen on public.posting_aufgaben;
create policy posting_aufgaben_anlegen on public.posting_aufgaben for insert to authenticated
  with check ((select public.ist_mitglied()));
drop policy if exists posting_aufgaben_aendern on public.posting_aufgaben;
create policy posting_aufgaben_aendern on public.posting_aufgaben for update to authenticated
  using ((select public.ist_mitglied(array['gruender'])))
  with check ((select public.ist_mitglied(array['gruender'])));

revoke all on public.posting_kanaele from anon, public;
revoke all on public.posting_beitraege from anon, public;
revoke all on public.posting_aufgaben from anon, public;
grant select, update on public.posting_kanaele to authenticated;
grant select, insert, update, delete on public.posting_beitraege to authenticated;
grant select, insert, update on public.posting_aufgaben to authenticated;

revoke all on function public.posting_ergebnis_sauber(text) from public, anon;
revoke all on function public.posting_medien_pruefen(jsonb) from public, anon;
revoke all on function public.posting_zusatz_pruefen(jsonb) from public, anon;
revoke all on function public.posting_kanal_pruefen() from public, anon;
revoke all on function public.posting_beitrag_pruefen() from public, anon;
revoke all on function public.posting_aufgabe_danach() from public, anon;
revoke all on function public.posting_aufgabe_pruefen() from public, anon;
grant execute on function public.posting_ergebnis_sauber(text) to authenticated;
grant execute on function public.posting_medien_pruefen(jsonb) to authenticated;
grant execute on function public.posting_zusatz_pruefen(jsonb) to authenticated;
grant execute on function public.posting_kanal_pruefen() to authenticated;
grant execute on function public.posting_beitrag_pruefen() to authenticated;
grant execute on function public.posting_aufgabe_danach() to authenticated;
grant execute on function public.posting_aufgabe_pruefen() to authenticated;

do $seq$
declare s text;
begin
  foreach s in array array['posting_kanaele_id_seq', 'posting_beitraege_id_seq', 'posting_aufgaben_id_seq'] loop
    execute format('revoke all on sequence public.%I from anon, public', s);
    execute format('grant usage, select on sequence public.%I to authenticated', s);
  end loop;
end $seq$;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('posting-medien', 'posting-medien', false, 52428800, array['image/jpeg', 'image/png', 'image/webp', 'video/mp4'])
on conflict (id) do update set
  public = false,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "posting_medien_lesen" on storage.objects;
create policy "posting_medien_lesen" on storage.objects for select to authenticated
  using (bucket_id = 'posting-medien' and (select public.ist_mitglied()));
drop policy if exists "posting_medien_anlegen" on storage.objects;
create policy "posting_medien_anlegen" on storage.objects for insert to authenticated
  with check (bucket_id = 'posting-medien'
    and (select public.ist_mitglied(array['gruender']))
    and (storage.foldername(name))[1] = (select auth.uid()::text));
drop policy if exists "posting_medien_loeschen" on storage.objects;
create policy "posting_medien_loeschen" on storage.objects for delete to authenticated
  using (bucket_id = 'posting-medien'
    and (select public.ist_mitglied(array['gruender']))
    and (storage.foldername(name))[1] = (select auth.uid()::text));

-- 98 aktive Kanäle. Anschluss bleibt beim zweiten Lauf unangetastet.
-- Channel inventory is not seeded. Add your own rows in supabase/seed.example.sql.

do $pruefung$
begin
  if to_regclass('public.posting_kanaele') is null then raise exception 'FEHLER: posting_kanaele fehlt'; end if;
  if to_regclass('public.posting_beitraege') is null then raise exception 'FEHLER: posting_beitraege fehlt'; end if;
  if to_regclass('public.posting_aufgaben') is null then raise exception 'FEHLER: posting_aufgaben fehlt'; end if;
      if exists (select 1 from public.posting_kanaele where veroeffentlichung <> 'official_api' and (automatisch or anschluss <> 'aus')) then
    raise exception 'FEHLER: Kanal ohne Schnittstelle steht auf automatisch';
  end if;
  if not (select relrowsecurity from pg_class where oid = 'public.posting_beitraege'::regclass) then
    raise exception 'FEHLER: RLS auf posting_beitraege ist aus';
  end if;
  if not exists (select 1 from storage.buckets where id = 'posting-medien' and not public) then
    raise exception 'FEHLER: Bucket posting-medien fehlt oder ist öffentlich';
  end if;
  if exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'content_posts' and policyname like 'posting_%') then
    raise exception 'FEHLER: Posting-Regel liegt auf content_posts';
  end if;
end $pruefung$;

commit;

-- >>> migrations/0027_cms.sql
-- Content Factory, Migration 0027: CMS-Felder für die vereinigte Content-Seite
-- Einmalig im Supabase SQL-Editor des Projekts your Supabase project ausführen, nach 0023.
-- Danach direkt 0027_selbsttest.sql ausführen (erwartet „ALLE PRUEFUNGEN BESTANDEN“).
--
-- 0019, 0025 und 0026 sind auf anderen Branches vergeben. Diese Datei nimmt 0027.
-- Sie ändert content_posts, content_wuensche und den Publisher nicht.
-- status und freigabe bleiben wie in 0023: ohne Freigabe sendet der Publisher nichts.
--
-- Was sich ändert (nur zusätzliche Spalten und ein eigener Trigger):
--  1. posting_beitraege.pipeline: entwurf, pruefung, freigabe. Nach der Freigabe gilt der Status.
--  2. format, sprache, qc_notiz, aenderung_notiz, gruppe, repost_von, repost_nach_tagen.
--  3. posting_kanaele.marke darf zusätzlich Content Factory sein. Bestehende Kanäle bleiben unverändert.
--
-- Idempotent. Der Trigger aus 0023 (posting_beitrag_pruefen) bleibt unangetastet.

begin;

alter table public.posting_beitraege add column if not exists pipeline text not null default 'entwurf';
alter table public.posting_beitraege add column if not exists format text not null default '';
alter table public.posting_beitraege add column if not exists sprache text not null default '';
alter table public.posting_beitraege add column if not exists qc_notiz text not null default '';
alter table public.posting_beitraege add column if not exists aenderung_notiz text not null default '';
alter table public.posting_beitraege add column if not exists gruppe text not null default '';
alter table public.posting_beitraege add column if not exists repost_von bigint;
alter table public.posting_beitraege add column if not exists repost_nach_tagen integer;

do $fk$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'posting_beitraege_repost_von_fkey'
  ) then
    alter table public.posting_beitraege
      add constraint posting_beitraege_repost_von_fkey
      foreign key (repost_von) references public.posting_beitraege(id) on delete set null;
  end if;
end $fk$;

alter table public.posting_beitraege drop constraint if exists posting_beitraege_pipeline_check;
alter table public.posting_beitraege
  add constraint posting_beitraege_pipeline_check
  check (pipeline in ('entwurf', 'pruefung', 'freigabe'));

alter table public.posting_beitraege drop constraint if exists posting_beitraege_format_check;
alter table public.posting_beitraege
  add constraint posting_beitraege_format_check
  check (format in ('', 'Reel', 'Karussell', 'LinkedIn', 'Substack', 'Newsletter', 'TikTok', 'YouTube', 'X'));

alter table public.posting_beitraege drop constraint if exists posting_beitraege_sprache_check;
alter table public.posting_beitraege
  add constraint posting_beitraege_sprache_check
  check (sprache in ('', 'de', 'en'));

alter table public.posting_beitraege drop constraint if exists posting_beitraege_repost_tage_check;
alter table public.posting_beitraege
  add constraint posting_beitraege_repost_tage_check
  check (repost_nach_tagen is null or (repost_nach_tagen between 1 and 365));

alter table public.posting_kanaele drop constraint if exists posting_kanaele_marke_check;
alter table public.posting_kanaele
  add constraint posting_kanaele_marke_check
  check (marke ~ '^[a-z0-9][a-z0-9-]{0,38}$');

create index if not exists posting_beitraege_pipeline_idx
  on public.posting_beitraege (pipeline, geplant_fuer)
  where status = 'entwurf';
create index if not exists posting_beitraege_gruppe_idx
  on public.posting_beitraege (gruppe)
  where gruppe <> '';

comment on column public.posting_beitraege.pipeline is
  'CMS: Entwurf, Prüfung oder Zur Freigabe. Die Freigabe selbst bleibt freigabe/status aus 0023.';
comment on column public.posting_beitraege.repost_nach_tagen is
  'CMS: optionaler Hinweis, nach so vielen Tagen einen neuen Entwurf anzulegen. Legt nichts automatisch an und sendet nichts.';

create or replace function public.posting_beitrag_cms_pruefen() returns trigger
language plpgsql set search_path = public as $fn$
declare
  gruender boolean := public.ist_mitglied(array['gruender']);
  technik boolean := public.ist_mitglied(array['technisch']);
  editor boolean := auth.uid() is null and current_user in ('postgres', 'supabase_admin');
  sprache_soll text;
begin
  if tg_op = 'INSERT' then
    new.pipeline := 'entwurf';
    new.format := case when new.format in ('Reel', 'Karussell', 'LinkedIn', 'Substack', 'Newsletter', 'TikTok', 'YouTube', 'X') then new.format else '' end;
    sprache_soll := 'de';
    new.sprache := case when new.sprache in ('de', 'en') then new.sprache else sprache_soll end;
    
    
    new.qc_notiz := left(btrim(coalesce(new.qc_notiz, '')), 1000);
    new.aenderung_notiz := left(btrim(coalesce(new.aenderung_notiz, '')), 1000);
    new.gruppe := left(btrim(coalesce(new.gruppe, '')), 80);
    if new.repost_nach_tagen is not null and (new.repost_nach_tagen < 1 or new.repost_nach_tagen > 365) then
      raise exception 'Repost-Abstand liegt zwischen 1 und 365 Tagen' using errcode = 'P0001';
    end if;
    if new.repost_von is not null and not exists (select 1 from public.posting_beitraege where id = new.repost_von) then
      raise exception 'Repost-Vorlage nicht gefunden' using errcode = 'P0001';
    end if;
    return new;
  end if;

  if editor then
    return new;
  end if;

  -- Publisher und technisches Konto ändern die CMS-Felder nicht.
  if technik and not gruender then
    new.pipeline := old.pipeline;
    new.format := old.format;
    new.sprache := old.sprache;
    new.qc_notiz := old.qc_notiz;
    new.aenderung_notiz := old.aenderung_notiz;
    new.gruppe := old.gruppe;
    new.repost_von := old.repost_von;
    new.repost_nach_tagen := old.repost_nach_tagen;
    return new;
  end if;

  if not gruender then
    raise exception 'Beiträge ändern nur Gründer' using errcode = '42501';
  end if;

  if old.status in ('entwurf', 'abgelehnt', 'fehlgeschlagen') then
    if new.pipeline not in ('entwurf', 'pruefung', 'freigabe') then
      raise exception 'Pipeline ist Entwurf, Prüfung oder Zur Freigabe' using errcode = 'P0001';
    end if;
    new.format := case when new.format in ('', 'Reel', 'Karussell', 'LinkedIn', 'Substack', 'Newsletter', 'TikTok', 'YouTube', 'X') then new.format else old.format end;
    if new.marke = 'brand-c' then
      new.sprache := 'en';
    elsif new.marke = 'brand-b' then
      new.sprache := 'de';
    elsif new.sprache not in ('', 'de', 'en') then
      new.sprache := old.sprache;
    end if;
    new.qc_notiz := left(btrim(coalesce(new.qc_notiz, '')), 1000);
    new.aenderung_notiz := left(btrim(coalesce(new.aenderung_notiz, '')), 1000);
    new.gruppe := left(btrim(coalesce(new.gruppe, '')), 80);
    new.repost_von := old.repost_von;
    if new.repost_nach_tagen is not null and (new.repost_nach_tagen < 1 or new.repost_nach_tagen > 365) then
      raise exception 'Repost-Abstand liegt zwischen 1 und 365 Tagen' using errcode = 'P0001';
    end if;
  else
    new.pipeline := old.pipeline;
    new.format := old.format;
    new.sprache := old.sprache;
    new.qc_notiz := old.qc_notiz;
    new.aenderung_notiz := old.aenderung_notiz;
    new.gruppe := old.gruppe;
    new.repost_von := old.repost_von;
    -- Nach der Veröffentlichung darf der Hinweis für einen späteren Repost noch gesetzt werden.
    if old.status = 'veroeffentlicht' then
      if new.repost_nach_tagen is not null and (new.repost_nach_tagen < 1 or new.repost_nach_tagen > 365) then
        raise exception 'Repost-Abstand liegt zwischen 1 und 365 Tagen' using errcode = 'P0001';
      end if;
    else
      new.repost_nach_tagen := old.repost_nach_tagen;
    end if;
  end if;

  -- Freigabe setzt die Pipeline nicht zurück und umgeht die Freigabe nicht.
  if new.freigabe = 'freigegeben' then
    new.pipeline := old.pipeline;
  end if;
  return new;
end $fn$;

-- Name nach trg_posting_beitraege_pruefen, damit Marke und Status aus 0023 schon stehen.
drop trigger if exists trg_posting_beitraege_cms on public.posting_beitraege;
drop trigger if exists trg_posting_beitraege_zz_cms on public.posting_beitraege;
create trigger trg_posting_beitraege_zz_cms
  before insert or update on public.posting_beitraege
  for each row execute function public.posting_beitrag_cms_pruefen();

revoke all on function public.posting_beitrag_cms_pruefen() from public, anon;
grant execute on function public.posting_beitrag_cms_pruefen() to authenticated;

do $pruefung$
begin
  if to_regclass('public.posting_beitraege') is null then
    raise exception 'FEHLER: posting_beitraege fehlt (Migration 0023)';
  end if;
  if not exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'posting_beitraege' and column_name = 'pipeline'
  ) then
    raise exception 'FEHLER: Spalte pipeline fehlt';
  end if;
  if not exists (
    select 1 from pg_trigger where tgname = 'trg_posting_beitraege_zz_cms'
  ) then
    raise exception 'FEHLER: CMS-Trigger fehlt';
  end if;
  if not exists (
    select 1 from pg_trigger where tgname = 'trg_posting_beitraege_pruefen'
  ) then
    raise exception 'FEHLER: Freigabe-Trigger aus 0023 fehlt';
  end if;
end $pruefung$;

commit;

-- >>> migrations/0028_cloud_automatik.sql
-- Content Factory, Migration 0028: Cloud-Automatik für das CMS
-- Einmalig im Supabase SQL-Editor des Projekts your Supabase project ausführen, nach 0023.
-- 0027 ist empfohlen (Pipeline-Felder), aber nicht zwingend. Danach 0028_selbsttest.sql
-- (erwartet „ALLE PRUEFUNGEN BESTANDEN“).
--
-- 0019, 0025 und 0026 liegen auf anderen Branches. Diese Datei nimmt 0028.
-- Sie ändert content_posts, content_wuensche und den Mac-Planer nicht.
-- Freigabe bleibt Pflicht: ohne freigabe = freigegeben sendet der Cloud-Lauf nichts.
--
-- Was sich ändert (nur zusätzlich, bestehende Regeln bleiben):
--  1. Tabellen cloud_automatik_laeufe und cloud_automatik_slots für Lauf-Log und Tages-Slots.
--  2. Das technische Konto darf Slot-Briefe als Entwurf anlegen (Text beginnt mit
--     „[SLOT-BRIEF Cloud-Automatik]“). Freigeben kann weiter nur ein Gründer.
--  3. Ein Slot-Brief lässt sich nicht freigeben, solange der Platzhalter-Text steht.
--  4. Funktion cloud_automatik_stand() liefert 28, solange diese Härtung da ist.
--  5. Zwei Resend-Newsletter-Kanäle: brand-c.example (Englisch) und brand-b.example (Deutsch).
--     plattform_code darf zusätzlich resend sein. Anschluss bleibt aus.
--
-- Idempotent. Ohne diese Migration läuft das CMS weiter, das Lauf-Log fehlt dann.

begin;

create table if not exists public.cloud_automatik_laeufe (
  id            bigint generated always as identity primary key,
  gestartet_am  timestamptz not null default now(),
  art           text not null default 'alles' check (art in ('alles', 'deckung', 'dispatch')),
  status        text not null default 'ok' check (status in ('ok', 'warnung', 'fehler')),
  bericht       jsonb not null default '{}'::jsonb,
  created_at    timestamptz not null default now()
);

create index if not exists cloud_automatik_laeufe_zeit_idx
  on public.cloud_automatik_laeufe (gestartet_am desc);

create table if not exists public.cloud_automatik_slots (
  id            bigint generated always as identity primary key,
  kanal_id      bigint not null references public.posting_kanaele(id) on delete restrict,
  tag           date not null,
  beitrag_id    bigint references public.posting_beitraege(id) on delete set null,
  stand         text not null default 'brief' check (stand in ('luecke', 'brief', 'angefangen', 'gefuellt')),
  sprache       text not null default '' check (sprache in ('', 'de', 'en')),
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  unique (kanal_id, tag)
);

create index if not exists cloud_automatik_slots_tag_idx
  on public.cloud_automatik_slots (tag, stand);

comment on table public.cloud_automatik_laeufe is
  'Cloud-Automatik: ein Eintrag je Lauf. Enthält Anzahlen und Warnungen, keine Zugangsdaten.';
comment on table public.cloud_automatik_slots is
  'Cloud-Automatik: Tages-Slot je aktivem Kanal. Der Brief ist ein Entwurf, keine Freigabe.';

drop trigger if exists trg_cloud_automatik_slots_updated_at on public.cloud_automatik_slots;
create trigger trg_cloud_automatik_slots_updated_at before update on public.cloud_automatik_slots
  for each row execute function public.set_updated_at();

alter table public.cloud_automatik_laeufe enable row level security;
alter table public.cloud_automatik_slots enable row level security;

drop policy if exists cloud_automatik_laeufe_lesen on public.cloud_automatik_laeufe;
create policy cloud_automatik_laeufe_lesen on public.cloud_automatik_laeufe for select to authenticated
  using ((select public.ist_mitglied()));
drop policy if exists cloud_automatik_laeufe_anlegen on public.cloud_automatik_laeufe;
create policy cloud_automatik_laeufe_anlegen on public.cloud_automatik_laeufe for insert to authenticated
  with check ((select public.ist_mitglied(array['technisch', 'gruender'])));

drop policy if exists cloud_automatik_slots_lesen on public.cloud_automatik_slots;
create policy cloud_automatik_slots_lesen on public.cloud_automatik_slots for select to authenticated
  using ((select public.ist_mitglied()));
drop policy if exists cloud_automatik_slots_schreiben on public.cloud_automatik_slots;
create policy cloud_automatik_slots_schreiben on public.cloud_automatik_slots for insert to authenticated
  with check ((select public.ist_mitglied(array['technisch', 'gruender'])));
drop policy if exists cloud_automatik_slots_aendern on public.cloud_automatik_slots;
create policy cloud_automatik_slots_aendern on public.cloud_automatik_slots for update to authenticated
  using ((select public.ist_mitglied(array['technisch', 'gruender'])))
  with check ((select public.ist_mitglied(array['technisch', 'gruender'])));

revoke all on public.cloud_automatik_laeufe from anon, public;
revoke all on public.cloud_automatik_slots from anon, public;
grant select, insert on public.cloud_automatik_laeufe to authenticated;
grant select, insert, update on public.cloud_automatik_slots to authenticated;

do $seq$
declare s text;
begin
  foreach s in array array['cloud_automatik_laeufe_id_seq', 'cloud_automatik_slots_id_seq'] loop
    execute format('revoke all on sequence public.%I from anon, public', s);
    execute format('grant usage, select on sequence public.%I to authenticated', s);
  end loop;
end $seq$;

-- Insert: Gründer wie bisher, technisches Konto nur Slot-Briefe. Freigabe unverändert.
create or replace function public.posting_beitrag_pruefen() returns trigger
language plpgsql set search_path = public as $fn$
declare
  k record;
  eingabe_extern text;
  gruender boolean := public.ist_mitglied(array['gruender']);
  technik boolean := public.ist_mitglied(array['technisch']);
  editor boolean := auth.uid() is null and current_user in ('postgres', 'supabase_admin');
begin
  if tg_op = 'INSERT' then
    if not gruender and not editor and not technik then
      raise exception 'Beiträge legen nur Gründer an' using errcode = '42501';
    end if;
    if technik and not gruender and not editor then
      if not starts_with(coalesce(new.text, ''), '[SLOT-BRIEF Cloud-Automatik]') then
        raise exception 'Das technische Konto legt nur Slot-Briefe der Cloud-Automatik an' using errcode = '42501';
      end if;
    end if;
    select * into k from public.posting_kanaele where id = new.kanal_id and aktiv;
    if k.id is null then
      raise exception 'Kanal nicht gefunden oder nicht aktiv' using errcode = 'P0001';
    end if;
    if new.geplant_fuer is null or new.geplant_fuer > now() + interval '400 days' then
      raise exception 'Der Termin fehlt oder liegt zu weit in der Zukunft' using errcode = 'P0001';
    end if;
    new.marke := k.marke;
    new.plattform_code := k.plattform_code;
    new.status := 'entwurf';
    new.freigabe := 'offen';
    new.freigegeben_am := null;
    new.freigegeben_von := null;
    new.ergebnis := '';
    new.extern_id := '';
    new.versuch_am := null;
    new.von := auth.uid();
    new.titel := left(btrim(coalesce(new.titel, '')), 300);
    new.text := left(coalesce(new.text, ''), 10000);
    new.medien := public.posting_medien_pruefen(coalesce(new.medien, '[]'::jsonb));
    new.zusatz := public.posting_zusatz_pruefen(coalesce(new.zusatz, '{}'::jsonb));
    return new;
  end if;

  if editor then
    new.ergebnis := public.posting_ergebnis_sauber(new.ergebnis);
    return new;
  end if;
  if old.status = 'veroeffentlicht' then
    raise exception 'Ein veröffentlichter Beitrag lässt sich nicht mehr ändern' using errcode = 'P0001';
  end if;

  if technik and not gruender then
    new.kanal_id := old.kanal_id;
    new.marke := old.marke;
    new.plattform_code := old.plattform_code;
    new.geplant_fuer := old.geplant_fuer;
    new.freigabe := old.freigabe;
    new.freigegeben_am := old.freigegeben_am;
    new.freigegeben_von := old.freigegeben_von;
    new.titel := old.titel;
    new.text := old.text;
    new.medien := old.medien;
    new.zusatz := old.zusatz;
    new.von := old.von;
    new.created_at := old.created_at;
    if old.freigabe <> 'freigegeben' then
      raise exception 'Ohne Freigabe veröffentlicht der Publisher nichts' using errcode = 'P0001';
    end if;
    if not (
      (old.status = 'freigegeben' and new.status in ('in_arbeit', 'freigegeben'))
      or (old.status = 'in_arbeit' and new.status in ('veroeffentlicht', 'fehlgeschlagen', 'freigegeben'))
    ) then
      raise exception 'Dieser Statuswechsel ist für den Publisher nicht erlaubt' using errcode = 'P0001';
    end if;
    if new.status = 'veroeffentlicht' and (old.status <> 'in_arbeit' or btrim(coalesce(new.extern_id, '')) = '') then
      raise exception 'Veröffentlicht wird nur mit Kennung und aus der Arbeit' using errcode = 'P0001';
    end if;
    if old.status = 'freigegeben' and new.status = 'in_arbeit' then
      new.versuch_am := now();
    else
      new.versuch_am := old.versuch_am;
    end if;
    if new.status <> 'veroeffentlicht' then
      new.extern_id := old.extern_id;
    else
      new.extern_id := left(btrim(new.extern_id), 200);
    end if;
    new.ergebnis := public.posting_ergebnis_sauber(new.ergebnis);
    return new;
  end if;

  if not gruender then
    raise exception 'Beiträge ändern nur Gründer' using errcode = '42501';
  end if;
  if old.status = 'in_arbeit' then
    raise exception 'Der Publisher arbeitet gerade an diesem Beitrag' using errcode = 'P0001';
  end if;

  eingabe_extern := new.extern_id;
  new.von := old.von;
  new.created_at := old.created_at;
  new.extern_id := old.extern_id;
  new.versuch_am := old.versuch_am;

  if old.status in ('entwurf', 'abgelehnt', 'fehlgeschlagen') then
    if new.kanal_id is distinct from old.kanal_id then
      select * into k from public.posting_kanaele where id = new.kanal_id and aktiv;
      if k.id is null then
        raise exception 'Kanal nicht gefunden oder nicht aktiv' using errcode = 'P0001';
      end if;
      new.marke := k.marke;
      new.plattform_code := k.plattform_code;
    else
      new.marke := old.marke;
      new.plattform_code := old.plattform_code;
    end if;
    if new.geplant_fuer is null or new.geplant_fuer > now() + interval '400 days' then
      raise exception 'Der Termin fehlt oder liegt zu weit in der Zukunft' using errcode = 'P0001';
    end if;
    new.titel := left(btrim(coalesce(new.titel, '')), 300);
    new.text := left(coalesce(new.text, ''), 10000);
    new.medien := public.posting_medien_pruefen(coalesce(new.medien, '[]'::jsonb));
    new.zusatz := public.posting_zusatz_pruefen(coalesce(new.zusatz, '{}'::jsonb));
  else
    new.kanal_id := old.kanal_id;
    new.marke := old.marke;
    new.plattform_code := old.plattform_code;
    new.geplant_fuer := old.geplant_fuer;
    new.titel := old.titel;
    new.text := old.text;
    new.medien := old.medien;
    new.zusatz := old.zusatz;
  end if;

  if new.freigabe = 'freigegeben' and old.freigabe is distinct from 'freigegeben' then
    if old.status not in ('entwurf', 'abgelehnt', 'fehlgeschlagen') then
      raise exception 'So lässt sich der Beitrag nicht freigeben' using errcode = 'P0001';
    end if;
    if starts_with(coalesce(new.text, ''), '[SLOT-BRIEF Cloud-Automatik]') then
      raise exception 'Slot-Brief ist noch kein fertiger Beitrag' using errcode = 'P0001';
    end if;
    if btrim(new.text) = '' and jsonb_array_length(new.medien) = 0 then
      raise exception 'Zum Freigeben braucht es einen Text oder ein Medium' using errcode = 'P0001';
    end if;
    select * into k from public.posting_kanaele where id = new.kanal_id;
    new.freigegeben_am := now();
    new.freigegeben_von := auth.uid();
    if k.veroeffentlichung = 'official_api' and k.automatisch and k.bestaetigt and k.aktiv then
      new.status := 'freigegeben';
    else
      new.status := 'manuell';
    end if;
  elsif new.freigabe = 'abgelehnt' and old.freigabe is distinct from 'abgelehnt' then
    if old.status in ('in_arbeit', 'veroeffentlicht') then
      raise exception 'Diesen Beitrag kann man nicht mehr ablehnen' using errcode = 'P0001';
    end if;
    new.status := 'abgelehnt';
    new.freigegeben_am := null;
    new.freigegeben_von := null;
  elsif new.freigabe = 'offen' and old.freigabe is distinct from 'offen' then
    if old.status not in ('abgelehnt', 'fehlgeschlagen', 'entwurf') then
      raise exception 'Zurück in den Entwurf geht nur vor dem Posten' using errcode = 'P0001';
    end if;
    new.status := 'entwurf';
    new.freigegeben_am := null;
    new.freigegeben_von := null;
  elsif old.status = 'fehlgeschlagen' and new.status = 'freigegeben' and old.freigabe = 'freigegeben' then
    select * into k from public.posting_kanaele where id = new.kanal_id;
    if k.veroeffentlichung = 'official_api' and k.automatisch and k.bestaetigt and k.aktiv then
      new.status := 'freigegeben';
    else
      new.status := 'manuell';
    end if;
    new.freigabe := 'freigegeben';
    new.freigegeben_am := old.freigegeben_am;
    new.freigegeben_von := old.freigegeben_von;
    new.ergebnis := '';
  elsif old.status in ('manuell', 'fehlgeschlagen', 'freigegeben') and new.status = 'manuell' and old.freigabe = 'freigegeben' then
    new.status := 'manuell';
    new.freigabe := 'freigegeben';
    new.freigegeben_am := old.freigegeben_am;
    new.freigegeben_von := old.freigegeben_von;
  elsif old.status in ('manuell', 'fehlgeschlagen', 'freigegeben') and new.status = 'veroeffentlicht' and old.freigabe = 'freigegeben' then
    new.status := 'veroeffentlicht';
    new.freigabe := 'freigegeben';
    if btrim(coalesce(eingabe_extern, '')) <> '' then
      new.extern_id := left(btrim(eingabe_extern), 200);
    end if;
    if btrim(coalesce(new.ergebnis, '')) = '' then
      new.ergebnis := 'Von Hand als veröffentlicht markiert.';
    end if;
  else
    new.status := old.status;
    new.freigabe := old.freigabe;
    new.freigegeben_am := old.freigegeben_am;
    new.freigegeben_von := old.freigegeben_von;
  end if;

  new.ergebnis := public.posting_ergebnis_sauber(new.ergebnis);
  return new;
end $fn$;

drop policy if exists posting_beitraege_anlegen on public.posting_beitraege;
create policy posting_beitraege_anlegen on public.posting_beitraege for insert to authenticated
  with check ((select public.ist_mitglied(array['gruender', 'technisch'])));

create or replace function public.cloud_automatik_stand() returns integer
language plpgsql stable security invoker set search_path = public as $fn$
begin
  if to_regclass('public.cloud_automatik_laeufe') is null then return 0; end if;
  if to_regclass('public.cloud_automatik_slots') is null then return 0; end if;
  if not exists (
    select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'posting_beitrag_pruefen'
      and pg_get_functiondef(p.oid) like '%SLOT-BRIEF Cloud-Automatik%'
  ) then
    return 23;
  end if;
  return 28;
end $fn$;

revoke all on function public.cloud_automatik_stand() from public, anon;
grant execute on function public.cloud_automatik_stand() to authenticated;
revoke all on function public.posting_beitrag_pruefen() from public, anon;
grant execute on function public.posting_beitrag_pruefen() to authenticated;

alter table public.posting_kanaele drop constraint if exists posting_kanaele_plattform_code_check;
alter table public.posting_kanaele
  add constraint posting_kanaele_plattform_code_check
  check (plattform_code in (
    'instagram', 'linkedin', 'substack', 'tiktok', 'youtube', 'bluesky', 'pinterest', 'mastodon',
    'tumblr', 'reddit', 'xing', 'hashnode', 'kick', 'podcast', 'snapchat', 'medium', 'twitch', 'x',
    'resend'));

-- Channel inventory is not seeded. Add your own rows in supabase/seed.example.sql.

do $pruefung$
begin
  if to_regclass('public.posting_beitraege') is null then
    raise exception 'FEHLER: posting_beitraege fehlt (Migration 0023)';
  end if;
    if to_regclass('public.cloud_automatik_laeufe') is null then
    raise exception 'FEHLER: cloud_automatik_laeufe fehlt';
  end if;
  if not exists (select 1 from pg_trigger where tgname = 'trg_posting_beitraege_pruefen') then
    raise exception 'FEHLER: Freigabe-Trigger aus 0023 fehlt';
  end if;
  if exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'content_posts' and policyname like 'cloud_automatik_%') then
    raise exception 'FEHLER: Cloud-Regel liegt auf content_posts';
  end if;
end $pruefung$;

commit;

-- >>> migrations/0029_rohmaterial_eingang.sql
-- Content Factory, Migration 0029: Rohmaterial-Eingang
-- Einmalig im Supabase SQL-Editor des Projekts your Supabase project ausführen, nach 0028.
-- Danach 0029_selbsttest.sql (erwartet „ALLE PRUEFUNGEN BESTANDEN“).
--
-- 0019, 0025 und 0026 liegen auf anderen Branches. Diese Datei nimmt 0029.
-- Sie ändert content_posts, posting_* und den Mac-Planer nicht.
--
-- Was sich ändert:
--  1. Tabelle rohmaterial_eingang: unsortierte Rohvideos aus /rohmaterial.
--     Die Datei liegt im privaten Vercel-Blob-Store, hier stehen Name, Pfad, Größe, Notiz, Status.
--  2. Zugriff wie bei den CMS-Tabellen: Gründer und technisches Konto. Mitarbeiter sehen nichts.
--  3. Kein Realtime. Die Seite lädt beim Öffnen und nach jedem Upload.
--
-- Idempotent.

begin;

create table if not exists public.rohmaterial_eingang (
  id                 bigint generated always as identity primary key,
  original_filename  text not null,
  blob_url           text not null,
  blob_pathname      text not null,
  content_type       text not null default '',
  size_bytes         bigint not null,
  marke              text,
  notiz              text,
  status             text not null default 'neu',
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  processed_at       timestamptz,
  constraint rohmaterial_eingang_status_check check (status in
    ('neu', 'in_bearbeitung', 'geschnitten', 'eingeplant', 'verworfen')),
  constraint rohmaterial_eingang_size_check check (size_bytes > 0),
  constraint rohmaterial_eingang_pfad_check check (
    blob_pathname like 'eingang/%' and blob_pathname !~ '\.\.' and char_length(blob_pathname) <= 300),
  constraint rohmaterial_eingang_url_check check (blob_url like 'https://%' and char_length(blob_url) <= 800),
  constraint rohmaterial_eingang_name_check check (char_length(original_filename) between 1 and 240)
);

create unique index if not exists rohmaterial_eingang_pfad_idx
  on public.rohmaterial_eingang (blob_pathname);
create index if not exists rohmaterial_eingang_status_idx
  on public.rohmaterial_eingang (status, created_at desc);
create index if not exists rohmaterial_eingang_zeit_idx
  on public.rohmaterial_eingang (created_at desc);

comment on table public.rohmaterial_eingang is
  'Rohmaterial-Eingang: unsortierte Videos aus /rohmaterial. Datei im privaten Vercel-Blob-Store.';

drop trigger if exists trg_rohmaterial_eingang_updated_at on public.rohmaterial_eingang;
create trigger trg_rohmaterial_eingang_updated_at before update on public.rohmaterial_eingang
  for each row execute function public.set_updated_at();

alter table public.rohmaterial_eingang enable row level security;

drop policy if exists rohmaterial_eingang_lesen on public.rohmaterial_eingang;
create policy rohmaterial_eingang_lesen on public.rohmaterial_eingang for select to authenticated
  using ((select public.ist_mitglied()));
drop policy if exists rohmaterial_eingang_anlegen on public.rohmaterial_eingang;
create policy rohmaterial_eingang_anlegen on public.rohmaterial_eingang for insert to authenticated
  with check ((select public.ist_mitglied()));
drop policy if exists rohmaterial_eingang_aendern on public.rohmaterial_eingang;
create policy rohmaterial_eingang_aendern on public.rohmaterial_eingang for update to authenticated
  using ((select public.ist_mitglied()))
  with check ((select public.ist_mitglied()));
drop policy if exists rohmaterial_eingang_loeschen on public.rohmaterial_eingang;
create policy rohmaterial_eingang_loeschen on public.rohmaterial_eingang for delete to authenticated
  using ((select public.ist_mitglied()));

revoke all on public.rohmaterial_eingang from anon, public, authenticated;
grant select, insert, update, delete on public.rohmaterial_eingang to authenticated;

do $seq$
declare s text;
begin
  s := pg_get_serial_sequence('public.rohmaterial_eingang', 'id');
  if s is not null then
    execute format('revoke all on sequence %s from anon, public', s);
    execute format('grant usage, select on sequence %s to authenticated', s);
  end if;
end $seq$;

do $pruefung$
begin
  if to_regclass('public.rohmaterial_eingang') is null then
    raise exception 'FEHLER: rohmaterial_eingang fehlt';
  end if;
  if not (select relrowsecurity from pg_class where oid = 'public.rohmaterial_eingang'::regclass) then
    raise exception 'FEHLER: RLS auf rohmaterial_eingang ist aus';
  end if;
end
$pruefung$;

commit;

-- >>> migrations/0030_cms_masse_snapchat.sql
-- Content Factory, Migration 0030: Main/Masse, Snapchat-Warteschlange, Resend-Prüfregel
-- Einmalig im Supabase SQL-Editor des Projekts your Supabase project ausführen, nach 0023 und 0028.
-- 0027 ist empfohlen. Danach 0030_selbsttest.sql (erwartet „ALLE PRUEFUNGEN BESTANDEN“).
--
-- Nummern: 0026 liegt auf feat/konten99-register (PR #65) und setzt
-- posting_kanaele_plattform_code_check ohne 'resend'. 0029 liegt auf PR #69 (/rohmaterial).
-- Diese Datei nimmt 0030. Nach einem späteren 0026 diese Datei erneut ausführen,
-- damit 'resend' wieder in der Prüfregel steht.
--
-- Was sich ändert:
--  1. posting_kanaele.konto_art: main, masse oder sonst. Main und Masse mischen sich nicht.
--  2. Fehlende Masse-Kanäle: brand-a-clips (Instagram, TikTok) und TikTok für
--     brand-a-clips, brand-b-de, brand-b-world.
--  3. Snapchat: nur brand-b|snapchat|brand-b bleibt aktiv. Stadt-Kanäle aktiv = false.
--     Zusatz snap_typ, snap_tags, snap_link, snap_sound. exportiert_am am Beitrag.
--  4. posting_kanaele_plattform_code_check erlaubt resend und alle bisher genutzten Codes.
--  5. Format darf zusätzlich Spotlight und Story sein.
--
-- Idempotent. Ändert content_posts und /rohmaterial nicht. Freigabe bleibt Pflicht.
-- Nach 0030 0023_posting.sql nicht erneut ausführen.

begin;

-- 1. Plattform-Codes: 0023 + resend (0028) + Register-Codes aus 0026.
--    Ein zweiter Lauf und ein Lauf nach 0026 stellen resend wieder her.
alter table public.posting_kanaele drop constraint if exists posting_kanaele_plattform_code_check;
alter table public.posting_kanaele
  add constraint posting_kanaele_plattform_code_check
  check (plattform_code in (
    'instagram', 'linkedin', 'substack', 'tiktok', 'youtube', 'bluesky', 'pinterest', 'mastodon',
    'tumblr', 'reddit', 'xing', 'hashnode', 'kick', 'podcast', 'snapchat', 'medium', 'twitch', 'x',
    'resend',
    'facebook', 'threads', 'telegram', 'whatsapp_kanal', 'discord', 'google_business', 'beehiiv'));

-- 2. Main vs. Masse
alter table public.posting_kanaele add column if not exists konto_art text not null default 'sonst';
alter table public.posting_kanaele drop constraint if exists posting_kanaele_konto_art_check;
alter table public.posting_kanaele
  add constraint posting_kanaele_konto_art_check
  check (konto_art in ('main', 'masse', 'sonst'));

alter table public.posting_beitraege add column if not exists gruppe text not null default '';
alter table public.posting_beitraege add column if not exists format text not null default '';
alter table public.posting_beitraege add column if not exists konto_art text not null default 'sonst';
alter table public.posting_beitraege drop constraint if exists posting_beitraege_konto_art_check;
alter table public.posting_beitraege
  add constraint posting_beitraege_konto_art_check
  check (konto_art in ('main', 'masse', 'sonst'));

alter table public.posting_beitraege add column if not exists exportiert_am timestamptz;

comment on column public.posting_kanaele.konto_art is
  'main = Hauptkonto der Marke, masse = Clipping/Masse, sonst = übrige Konten. Main und Masse nicht mischen.';
comment on column public.posting_beitraege.konto_art is
  'Kopie von posting_kanaele.konto_art. Die Datenbank setzt den Wert beim Speichern.';
comment on column public.posting_beitraege.exportiert_am is
  'Snapchat: Zeitpunkt, zu dem Text und Medien für Spotlight oder Story exportiert wurden.';

create index if not exists posting_kanaele_konto_art_idx on public.posting_kanaele (konto_art, plattform_code);
create index if not exists posting_beitraege_konto_art_idx on public.posting_beitraege (konto_art, geplant_fuer);
create index if not exists posting_beitraege_snap_export_idx on public.posting_beitraege (geplant_fuer)
  where plattform_code = 'snapchat' and exportiert_am is null;

-- 3. Fehlende Masse-Kanäle. Anschluss bleibt aus.
-- Channel inventory is not seeded. Add your own rows in supabase/seed.example.sql.

-- Bestehende Kanäle einordnen. Hauptkonten zuerst, dann Masse, Rest bleibt sonst.
update public.posting_kanaele set konto_art = 'main'
where lower(handle) in (
  'brand-b', '@brand-b', 'brand-b', 'brand-b.example', 'brand-b', 'brand-b.bsky.social',
  'brand-a', 'brand-a.bsky.social',
  'brand-c', 'brand-c.example', 'brand-c.bsky.social'
)
or (plattform_code = 'snapchat' and handle = 'brand-b');

update public.posting_kanaele set konto_art = 'masse'
where lower(handle) in (
  'brand-a-clips', 'brand-a-clips', 'brand-a', 'brand-a',
  'brand-a-clips', 'brand-a-clips',
  'brand-b-de', 'brand-b-world'
);

update public.posting_kanaele
set aktiv = false,
    automatisch = false,
    anschluss = 'aus',
    hinweis = 'Stadt-Kanal. Snapchat läuft nur über das Hauptkonto brand-b.'
where schluessel in (
  'brand-b|snapchat|brand-b-city-a',
  'brand-b|snapchat|brand-b-city-b',
  'brand-b|snapchat|brand-b-city-c'
);

update public.posting_kanaele
set konto_art = 'main',
    hinweis = case when hinweis = '' then 'brand-b Hauptkonto Snapchat. Spotlight und Story von Hand.' else hinweis end
where schluessel = 'brand-b|snapchat|brand-b';

update public.posting_beitraege b
set konto_art = k.konto_art
from public.posting_kanaele k
where k.id = b.kanal_id;

-- 4. Format Spotlight / Story
alter table public.posting_beitraege drop constraint if exists posting_beitraege_format_check;
alter table public.posting_beitraege
  add constraint posting_beitraege_format_check
  check (format in ('', 'Reel', 'Karussell', 'LinkedIn', 'Substack', 'Newsletter', 'TikTok', 'YouTube', 'X', 'Spotlight', 'Story'));

-- 5. Zusatzfelder inkl. Snapchat
create or replace function public.posting_zusatz_pruefen(z jsonb) returns jsonb
language plpgsql stable set search_path = public as $fn$
declare k text; v text; n int := 0;
  erlaubt text[] := array[
    'subreddit', 'board_id', 'publication_id', 'privacy',
    'snap_typ', 'snap_tags', 'snap_link', 'snap_sound'
  ];
  max_len int;
begin
  if z is null or z = 'null'::jsonb then return '{}'::jsonb; end if;
  if jsonb_typeof(z) <> 'object' then
    raise exception 'Zusatz muss ein Objekt sein' using errcode = 'P0001';
  end if;
  if z ?| array['token', 'passwort', 'secret', 'api_key', 'authorization', 'bearer', 'service_role'] then
    raise exception 'In den Zusatz gehören keine Zugangsdaten' using errcode = 'P0001';
  end if;
  for k in select jsonb_object_keys(z) loop
    n := n + 1;
    if n > 12 then raise exception 'Zu viele Zusatzfelder' using errcode = 'P0001'; end if;
    if not (k = any (erlaubt)) then
      raise exception 'Unbekanntes Zusatzfeld' using errcode = 'P0001';
    end if;
    if jsonb_typeof(z -> k) <> 'string' then
      raise exception 'Zusatzfelder sind Text' using errcode = 'P0001';
    end if;
    v := z ->> k;
    max_len := case when k = 'snap_tags' then 240 when k = 'snap_link' then 300 else 120 end;
    if char_length(v) > max_len or v ~ '[[:cntrl:]]' then
      raise exception 'Zusatzfeld ist zu lang' using errcode = 'P0001';
    end if;
    if k = 'snap_typ' and v <> '' and v not in ('spotlight', 'story') then
      raise exception 'Snapchat-Typ ist Spotlight oder Story' using errcode = 'P0001';
    end if;
    if k = 'snap_link' and v <> '' and v !~ '^https://' then
      raise exception 'Snapchat-Link nur als https' using errcode = 'P0001';
    end if;
  end loop;
  return z;
end $fn$;

-- konto_art am Kanal bleibt, wie die Migration sie setzt.
create or replace function public.posting_kanal_art_pruefen() returns trigger
language plpgsql set search_path = public as $fn$
declare
  editor boolean := auth.uid() is null and current_user in ('postgres', 'supabase_admin');
begin
  if tg_op = 'UPDATE' and not editor then
    new.konto_art := old.konto_art;
  end if;
  if new.konto_art is null or new.konto_art not in ('main', 'masse', 'sonst') then
    new.konto_art := 'sonst';
  end if;
  return new;
end $fn$;

drop trigger if exists trg_posting_kanaele_art on public.posting_kanaele;
create trigger trg_posting_kanaele_art before insert or update on public.posting_kanaele
  for each row execute function public.posting_kanal_art_pruefen();

-- 6. Beitragsprüfung: Fassung 0028 (Slot-Brief) plus konto_art, Snapchat-Export.
create or replace function public.posting_beitrag_pruefen() returns trigger
language plpgsql set search_path = public as $fn$
declare
  k record;
  eingabe_extern text;
  snap_zusatz jsonb;
  snap_export timestamptz;
  gruender boolean := public.ist_mitglied(array['gruender']);
  technik boolean := public.ist_mitglied(array['technisch']);
  editor boolean := auth.uid() is null and current_user in ('postgres', 'supabase_admin');
begin
  if tg_op = 'INSERT' then
    if not gruender and not editor and not technik then
      raise exception 'Beiträge legen nur Gründer an' using errcode = '42501';
    end if;
    if technik and not gruender and not editor then
      if not starts_with(coalesce(new.text, ''), '[SLOT-BRIEF Cloud-Automatik]') then
        raise exception 'Das technische Konto legt nur Slot-Briefe der Cloud-Automatik an' using errcode = '42501';
      end if;
    end if;
    select * into k from public.posting_kanaele where id = new.kanal_id and aktiv;
    if k.id is null then
      raise exception 'Kanal nicht gefunden oder nicht aktiv' using errcode = 'P0001';
    end if;
    if new.geplant_fuer is null or new.geplant_fuer > now() + interval '400 days' then
      raise exception 'Der Termin fehlt oder liegt zu weit in der Zukunft' using errcode = 'P0001';
    end if;
    new.marke := k.marke;
    new.plattform_code := k.plattform_code;
    new.konto_art := k.konto_art;
    new.status := 'entwurf';
    new.freigabe := 'offen';
    new.freigegeben_am := null;
    new.freigegeben_von := null;
    new.ergebnis := '';
    new.extern_id := '';
    new.versuch_am := null;
    new.von := auth.uid();
    new.exportiert_am := null;
    new.titel := left(btrim(coalesce(new.titel, '')), 300);
    new.text := left(coalesce(new.text, ''), 10000);
    new.medien := public.posting_medien_pruefen(coalesce(new.medien, '[]'::jsonb));
    new.zusatz := public.posting_zusatz_pruefen(coalesce(new.zusatz, '{}'::jsonb));
    return new;
  end if;

  if editor then
    new.ergebnis := public.posting_ergebnis_sauber(new.ergebnis);
    return new;
  end if;
  if old.status = 'veroeffentlicht' then
    raise exception 'Ein veröffentlichter Beitrag lässt sich nicht mehr ändern' using errcode = 'P0001';
  end if;

  if technik and not gruender then
    new.kanal_id := old.kanal_id;
    new.marke := old.marke;
    new.plattform_code := old.plattform_code;
    new.konto_art := old.konto_art;
    new.geplant_fuer := old.geplant_fuer;
    new.freigabe := old.freigabe;
    new.freigegeben_am := old.freigegeben_am;
    new.freigegeben_von := old.freigegeben_von;
    new.titel := old.titel;
    new.text := old.text;
    new.medien := old.medien;
    new.zusatz := old.zusatz;
    new.exportiert_am := old.exportiert_am;
    new.von := old.von;
    new.created_at := old.created_at;
    if old.freigabe <> 'freigegeben' then
      raise exception 'Ohne Freigabe veröffentlicht der Publisher nichts' using errcode = 'P0001';
    end if;
    if not (
      (old.status = 'freigegeben' and new.status in ('in_arbeit', 'freigegeben'))
      or (old.status = 'in_arbeit' and new.status in ('veroeffentlicht', 'fehlgeschlagen', 'freigegeben'))
    ) then
      raise exception 'Dieser Statuswechsel ist für den Publisher nicht erlaubt' using errcode = 'P0001';
    end if;
    if new.status = 'veroeffentlicht' and (old.status <> 'in_arbeit' or btrim(coalesce(new.extern_id, '')) = '') then
      raise exception 'Veröffentlicht wird nur mit Kennung und aus der Arbeit' using errcode = 'P0001';
    end if;
    if old.status = 'freigegeben' and new.status = 'in_arbeit' then
      new.versuch_am := now();
    else
      new.versuch_am := old.versuch_am;
    end if;
    if new.status <> 'veroeffentlicht' then
      new.extern_id := old.extern_id;
    else
      new.extern_id := left(btrim(new.extern_id), 200);
    end if;
    new.ergebnis := public.posting_ergebnis_sauber(new.ergebnis);
    return new;
  end if;

  if not gruender then
    raise exception 'Beiträge ändern nur Gründer' using errcode = '42501';
  end if;
  if old.status = 'in_arbeit' then
    raise exception 'Der Publisher arbeitet gerade an diesem Beitrag' using errcode = 'P0001';
  end if;

  eingabe_extern := new.extern_id;
  snap_zusatz := new.zusatz;
  snap_export := new.exportiert_am;
  new.von := old.von;
  new.created_at := old.created_at;
  new.extern_id := old.extern_id;
  new.versuch_am := old.versuch_am;
  new.konto_art := old.konto_art;

  if old.status in ('entwurf', 'abgelehnt', 'fehlgeschlagen') then
    if new.kanal_id is distinct from old.kanal_id then
      select * into k from public.posting_kanaele where id = new.kanal_id and aktiv;
      if k.id is null then
        raise exception 'Kanal nicht gefunden oder nicht aktiv' using errcode = 'P0001';
      end if;
      new.marke := k.marke;
      new.plattform_code := k.plattform_code;
      new.konto_art := k.konto_art;
    else
      new.marke := old.marke;
      new.plattform_code := old.plattform_code;
    end if;
    if new.geplant_fuer is null or new.geplant_fuer > now() + interval '400 days' then
      raise exception 'Der Termin fehlt oder liegt zu weit in der Zukunft' using errcode = 'P0001';
    end if;
    new.titel := left(btrim(coalesce(new.titel, '')), 300);
    new.text := left(coalesce(new.text, ''), 10000);
    new.medien := public.posting_medien_pruefen(coalesce(new.medien, '[]'::jsonb));
    new.zusatz := public.posting_zusatz_pruefen(coalesce(new.zusatz, '{}'::jsonb));
    new.exportiert_am := old.exportiert_am;
  else
    new.kanal_id := old.kanal_id;
    new.marke := old.marke;
    new.plattform_code := old.plattform_code;
    new.geplant_fuer := old.geplant_fuer;
    new.titel := old.titel;
    new.text := old.text;
    new.medien := old.medien;
    -- Snapchat: nach der Freigabe dürfen Metadaten und Exportzeit noch gesetzt werden.
    if old.plattform_code = 'snapchat' then
      new.zusatz := public.posting_zusatz_pruefen(coalesce(snap_zusatz, old.zusatz, '{}'::jsonb));
      new.exportiert_am := snap_export;
    else
      new.zusatz := old.zusatz;
      new.exportiert_am := old.exportiert_am;
    end if;
  end if;

  if new.freigabe = 'freigegeben' and old.freigabe is distinct from 'freigegeben' then
    if old.status not in ('entwurf', 'abgelehnt', 'fehlgeschlagen') then
      raise exception 'So lässt sich der Beitrag nicht freigeben' using errcode = 'P0001';
    end if;
    if starts_with(coalesce(new.text, ''), '[SLOT-BRIEF Cloud-Automatik]') then
      raise exception 'Slot-Brief ist noch kein fertiger Beitrag' using errcode = 'P0001';
    end if;
    if btrim(new.text) = '' and jsonb_array_length(new.medien) = 0 then
      raise exception 'Zum Freigeben braucht es einen Text oder ein Medium' using errcode = 'P0001';
    end if;
    select * into k from public.posting_kanaele where id = new.kanal_id;
    new.freigegeben_am := now();
    new.freigegeben_von := auth.uid();
    if k.veroeffentlichung = 'official_api' and k.automatisch and k.bestaetigt and k.aktiv then
      new.status := 'freigegeben';
    else
      new.status := 'manuell';
    end if;
  elsif new.freigabe = 'abgelehnt' and old.freigabe is distinct from 'abgelehnt' then
    if old.status in ('in_arbeit', 'veroeffentlicht') then
      raise exception 'Diesen Beitrag kann man nicht mehr ablehnen' using errcode = 'P0001';
    end if;
    new.status := 'abgelehnt';
    new.freigegeben_am := null;
    new.freigegeben_von := null;
  elsif new.freigabe = 'offen' and old.freigabe is distinct from 'offen' then
    if old.status not in ('abgelehnt', 'fehlgeschlagen', 'entwurf') then
      raise exception 'Zurück in den Entwurf geht nur vor dem Posten' using errcode = 'P0001';
    end if;
    new.status := 'entwurf';
    new.freigegeben_am := null;
    new.freigegeben_von := null;
  elsif old.status = 'fehlgeschlagen' and new.status = 'freigegeben' and old.freigabe = 'freigegeben' then
    select * into k from public.posting_kanaele where id = new.kanal_id;
    if k.veroeffentlichung = 'official_api' and k.automatisch and k.bestaetigt and k.aktiv then
      new.status := 'freigegeben';
    else
      new.status := 'manuell';
    end if;
    new.freigabe := 'freigegeben';
    new.freigegeben_am := old.freigegeben_am;
    new.freigegeben_von := old.freigegeben_von;
    new.ergebnis := '';
  elsif old.status in ('manuell', 'fehlgeschlagen', 'freigegeben') and new.status = 'manuell' and old.freigabe = 'freigegeben' then
    new.status := 'manuell';
    new.freigabe := 'freigegeben';
    new.freigegeben_am := old.freigegeben_am;
    new.freigegeben_von := old.freigegeben_von;
  elsif old.status in ('manuell', 'fehlgeschlagen', 'freigegeben') and new.status = 'veroeffentlicht' and old.freigabe = 'freigegeben' then
    new.status := 'veroeffentlicht';
    new.freigabe := 'freigegeben';
    if btrim(coalesce(eingabe_extern, '')) <> '' then
      new.extern_id := left(btrim(eingabe_extern), 200);
    end if;
    if btrim(coalesce(new.ergebnis, '')) = '' then
      new.ergebnis := 'Von Hand als veröffentlicht markiert.';
    end if;
  else
    new.status := old.status;
    new.freigabe := old.freigabe;
    new.freigegeben_am := old.freigegeben_am;
    new.freigegeben_von := old.freigegeben_von;
  end if;

  new.ergebnis := public.posting_ergebnis_sauber(new.ergebnis);
  return new;
end $fn$;

revoke all on function public.posting_beitrag_pruefen() from public, anon;
grant execute on function public.posting_beitrag_pruefen() to authenticated;

-- Main und Masse nicht in derselben Gruppe.
create or replace function public.posting_gruppe_art_pruefen() returns trigger
language plpgsql set search_path = public as $fn$
declare andere text;
begin
  if btrim(coalesce(new.gruppe, '')) = '' then
    return new;
  end if;
  select b.konto_art into andere
  from public.posting_beitraege b
  where b.gruppe = new.gruppe and b.id is distinct from new.id
  limit 1;
  if andere is not null and andere is distinct from new.konto_art then
    raise exception 'Main und Masse gehören nicht in dieselbe Gruppe' using errcode = 'P0001';
  end if;
  return new;
end $fn$;

-- Nach pruefen und zz_cms, damit konto_art und gruppe schon stehen.
drop trigger if exists trg_posting_beitraege_gruppe_art on public.posting_beitraege;
drop trigger if exists trg_posting_beitraege_zzz_gruppe_art on public.posting_beitraege;
create trigger trg_posting_beitraege_zzz_gruppe_art
  before insert or update on public.posting_beitraege
  for each row execute function public.posting_gruppe_art_pruefen();

-- 0027 lässt Spotlight und Story sonst nicht zu. Ohne 0027 fehlt die Funktion, dann nichts tun.
do $cmsfmt$
begin
  if exists (
    select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'posting_beitrag_cms_pruefen'
  ) then
    execute $fn$
create or replace function public.posting_beitrag_cms_pruefen() returns trigger
language plpgsql set search_path = public as $body$
declare
  gruender boolean := public.ist_mitglied(array['gruender']);
  technik boolean := public.ist_mitglied(array['technisch']);
  editor boolean := auth.uid() is null and current_user in ('postgres', 'supabase_admin');
  sprache_soll text;
  formate text[] := array['Reel', 'Karussell', 'LinkedIn', 'Substack', 'Newsletter', 'TikTok', 'YouTube', 'X', 'Spotlight', 'Story'];
begin
  if tg_op = 'INSERT' then
    new.pipeline := 'entwurf';
    new.format := case when new.format = any (formate) then new.format else '' end;
    sprache_soll := 'de';
    new.sprache := case when new.sprache in ('de', 'en') then new.sprache else sprache_soll end;
    
    
    new.qc_notiz := left(btrim(coalesce(new.qc_notiz, '')), 1000);
    new.aenderung_notiz := left(btrim(coalesce(new.aenderung_notiz, '')), 1000);
    new.gruppe := left(btrim(coalesce(new.gruppe, '')), 80);
    if new.repost_nach_tagen is not null and (new.repost_nach_tagen < 1 or new.repost_nach_tagen > 365) then
      raise exception 'Repost-Abstand liegt zwischen 1 und 365 Tagen' using errcode = 'P0001';
    end if;
    if new.repost_von is not null and not exists (select 1 from public.posting_beitraege where id = new.repost_von) then
      raise exception 'Repost-Vorlage nicht gefunden' using errcode = 'P0001';
    end if;
    return new;
  end if;

  if editor then
    return new;
  end if;

  if technik and not gruender then
    new.pipeline := old.pipeline;
    new.format := old.format;
    new.sprache := old.sprache;
    new.qc_notiz := old.qc_notiz;
    new.aenderung_notiz := old.aenderung_notiz;
    new.gruppe := old.gruppe;
    new.repost_von := old.repost_von;
    new.repost_nach_tagen := old.repost_nach_tagen;
    return new;
  end if;

  if not gruender then
    raise exception 'Beiträge ändern nur Gründer' using errcode = '42501';
  end if;

  if old.status in ('entwurf', 'abgelehnt', 'fehlgeschlagen') then
    if new.pipeline not in ('entwurf', 'pruefung', 'freigabe') then
      raise exception 'Pipeline ist Entwurf, Prüfung oder Zur Freigabe' using errcode = 'P0001';
    end if;
    new.format := case when new.format = '' or new.format = any (formate) then new.format else old.format end;
    if new.marke = 'brand-c' then
      new.sprache := 'en';
    elsif new.marke = 'brand-b' then
      new.sprache := 'de';
    elsif new.sprache not in ('', 'de', 'en') then
      new.sprache := old.sprache;
    end if;
    new.qc_notiz := left(btrim(coalesce(new.qc_notiz, '')), 1000);
    new.aenderung_notiz := left(btrim(coalesce(new.aenderung_notiz, '')), 1000);
    new.gruppe := left(btrim(coalesce(new.gruppe, '')), 80);
    new.repost_von := old.repost_von;
    if new.repost_nach_tagen is not null and (new.repost_nach_tagen < 1 or new.repost_nach_tagen > 365) then
      raise exception 'Repost-Abstand liegt zwischen 1 und 365 Tagen' using errcode = 'P0001';
    end if;
  else
    new.pipeline := old.pipeline;
    new.format := old.format;
    new.sprache := old.sprache;
    new.qc_notiz := old.qc_notiz;
    new.aenderung_notiz := old.aenderung_notiz;
    new.gruppe := old.gruppe;
    new.repost_von := old.repost_von;
    if old.status = 'veroeffentlicht' then
      if new.repost_nach_tagen is not null and (new.repost_nach_tagen < 1 or new.repost_nach_tagen > 365) then
        raise exception 'Repost-Abstand liegt zwischen 1 und 365 Tagen' using errcode = 'P0001';
      end if;
    else
      new.repost_nach_tagen := old.repost_nach_tagen;
    end if;
  end if;

  if new.freigabe = 'freigegeben' then
    new.pipeline := old.pipeline;
  end if;
  return new;
end $body$;
    $fn$;
  end if;
end $cmsfmt$;

create or replace function public.cms_masse_stand() returns integer
language plpgsql stable security invoker set search_path = public as $fn$
begin
  if to_regclass('public.posting_kanaele') is null then return 0; end if;
  if not exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'posting_kanaele' and column_name = 'konto_art'
  ) then
    return 28;
  end if;
  if not exists (
    select 1 from pg_constraint
    where conname = 'posting_kanaele_plattform_code_check'
      and pg_get_constraintdef(oid) like '%resend%'
  ) then
    return 26;
  end if;
  return 30;
end $fn$;

revoke all on function public.cms_masse_stand() from public, anon;
grant execute on function public.cms_masse_stand() to authenticated;

do $pruefung$
begin
  if to_regclass('public.posting_kanaele') is null then
    raise exception 'FEHLER: posting_kanaele fehlt (Migration 0023)';
  end if;
    if not exists (
    select 1 from pg_constraint
    where conname = 'posting_kanaele_plattform_code_check'
      and pg_get_constraintdef(oid) like '%resend%'
  ) then
    raise exception 'FEHLER: resend fehlt in posting_kanaele_plattform_code_check';
  end if;
  if (select count(*) from public.posting_kanaele where schluessel in (
    'brand-a|instagram|brand-a-clips', 'brand-a|tiktok|brand-a-clips', 'brand-a|tiktok|brand-a-clips',
    'brand-b|tiktok|brand-b-de', 'brand-b|tiktok|brand-b-world'
  )) <> 5 then
    raise exception 'FEHLER: Masse-Kanäle fehlen';
  end if;
  if (select aktiv from public.posting_kanaele where schluessel = 'brand-b|snapchat|brand-b') is not true then
    raise exception 'FEHLER: Snapchat-Hauptkonto ist nicht aktiv';
  end if;
  if exists (
    select 1 from public.posting_kanaele
    where schluessel in ('brand-b|snapchat|brand-b-city-a', 'brand-b|snapchat|brand-b-city-b', 'brand-b|snapchat|brand-b-city-c')
      and aktiv
  ) then
    raise exception 'FEHLER: Snapchat-Stadtkanal ist noch aktiv';
  end if;
  if exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'content_posts' and policyname like 'cms_masse_%') then
    raise exception 'FEHLER: CMS-Regel liegt auf content_posts';
  end if;
end $pruefung$;

commit;

-- >>> migrations/0031_slot_brief_praefix.sql
-- Content Factory, Migration 0031: Slot-Brief-Präfix der Cloud-Automatik
-- Einmalig im Supabase SQL-Editor des Projekts your Supabase project ausführen, nach 0028 und 0030.
-- Danach 0031_selbsttest.sql (erwartet „ALLE PRUEFUNGEN BESTANDEN“).
--
-- Ursache der HTTP-403 beim Anlegen der Slot-Briefe:
-- '[SLOT-BRIEF Cloud-Automatik]' ist 28 Zeichen lang. Die Prüfung in 0028/0030
-- verglich left(text, 27) mit dem ganzen Marker. left(..., 27) liefert
-- '[SLOT-BRIEF Cloud-Automatik' ohne schließende Klammer, der Vergleich schlug
-- deshalb immer fehl. Das technische Konto bekam „Das technische Konto legt nur
-- Slot-Briefe der Cloud-Automatik an“ (42501 → HTTP 403). Dieselbe Off-by-one-
-- Prüfung ließ Slot-Briefe außerdem zur Freigabe zu, weil der Gleichheitsvergleich
-- nie wahr wurde.
--
-- Was sich ändert:
--  1. posting_beitrag_pruefen prüft das Präfix mit starts_with, Länge 28.
--  2. Freigabe eines Slot-Briefs bleibt gesperrt, jetzt zuverlässig.
--  3. cloud_automatik_stand() bleibt 28, solange die Slot-Regel da ist.
--
-- Idempotent. Ändert content_posts nicht. Kein service_role. Freigabe bleibt Pflicht.
-- Nach 0031 0028 und 0030 nur erneut ausführen, wenn deren Dateien schon starts_with
-- enthalten. Die Dateien in diesem Stand tun das.

begin;

create or replace function public.posting_beitrag_pruefen() returns trigger
language plpgsql set search_path = public as $fn$
declare
  k record;
  eingabe_extern text;
  snap_zusatz jsonb;
  snap_export timestamptz;
  gruender boolean := public.ist_mitglied(array['gruender']);
  technik boolean := public.ist_mitglied(array['technisch']);
  editor boolean := auth.uid() is null and current_user in ('postgres', 'supabase_admin');
begin
  if tg_op = 'INSERT' then
    if not gruender and not editor and not technik then
      raise exception 'Beiträge legen nur Gründer an' using errcode = '42501';
    end if;
    if technik and not gruender and not editor then
      if not starts_with(coalesce(new.text, ''), '[SLOT-BRIEF Cloud-Automatik]') then
        raise exception 'Das technische Konto legt nur Slot-Briefe der Cloud-Automatik an' using errcode = '42501';
      end if;
    end if;
    select * into k from public.posting_kanaele where id = new.kanal_id and aktiv;
    if k.id is null then
      raise exception 'Kanal nicht gefunden oder nicht aktiv' using errcode = 'P0001';
    end if;
    if new.geplant_fuer is null or new.geplant_fuer > now() + interval '400 days' then
      raise exception 'Der Termin fehlt oder liegt zu weit in der Zukunft' using errcode = 'P0001';
    end if;
    new.marke := k.marke;
    new.plattform_code := k.plattform_code;
    new.konto_art := k.konto_art;
    new.status := 'entwurf';
    new.freigabe := 'offen';
    new.freigegeben_am := null;
    new.freigegeben_von := null;
    new.ergebnis := '';
    new.extern_id := '';
    new.versuch_am := null;
    new.von := auth.uid();
    new.exportiert_am := null;
    new.titel := left(btrim(coalesce(new.titel, '')), 300);
    new.text := left(coalesce(new.text, ''), 10000);
    new.medien := public.posting_medien_pruefen(coalesce(new.medien, '[]'::jsonb));
    new.zusatz := public.posting_zusatz_pruefen(coalesce(new.zusatz, '{}'::jsonb));
    return new;
  end if;

  if editor then
    new.ergebnis := public.posting_ergebnis_sauber(new.ergebnis);
    return new;
  end if;
  if old.status = 'veroeffentlicht' then
    raise exception 'Ein veröffentlichter Beitrag lässt sich nicht mehr ändern' using errcode = 'P0001';
  end if;

  if technik and not gruender then
    new.kanal_id := old.kanal_id;
    new.marke := old.marke;
    new.plattform_code := old.plattform_code;
    new.konto_art := old.konto_art;
    new.geplant_fuer := old.geplant_fuer;
    new.freigabe := old.freigabe;
    new.freigegeben_am := old.freigegeben_am;
    new.freigegeben_von := old.freigegeben_von;
    new.titel := old.titel;
    new.text := old.text;
    new.medien := old.medien;
    new.zusatz := old.zusatz;
    new.exportiert_am := old.exportiert_am;
    new.von := old.von;
    new.created_at := old.created_at;
    if old.freigabe <> 'freigegeben' then
      raise exception 'Ohne Freigabe veröffentlicht der Publisher nichts' using errcode = 'P0001';
    end if;
    if not (
      (old.status = 'freigegeben' and new.status in ('in_arbeit', 'freigegeben'))
      or (old.status = 'in_arbeit' and new.status in ('veroeffentlicht', 'fehlgeschlagen', 'freigegeben'))
    ) then
      raise exception 'Dieser Statuswechsel ist für den Publisher nicht erlaubt' using errcode = 'P0001';
    end if;
    if new.status = 'veroeffentlicht' and (old.status <> 'in_arbeit' or btrim(coalesce(new.extern_id, '')) = '') then
      raise exception 'Veröffentlicht wird nur mit Kennung und aus der Arbeit' using errcode = 'P0001';
    end if;
    if old.status = 'freigegeben' and new.status = 'in_arbeit' then
      new.versuch_am := now();
    else
      new.versuch_am := old.versuch_am;
    end if;
    if new.status <> 'veroeffentlicht' then
      new.extern_id := old.extern_id;
    else
      new.extern_id := left(btrim(new.extern_id), 200);
    end if;
    new.ergebnis := public.posting_ergebnis_sauber(new.ergebnis);
    return new;
  end if;

  if not gruender then
    raise exception 'Beiträge ändern nur Gründer' using errcode = '42501';
  end if;
  if old.status = 'in_arbeit' then
    raise exception 'Der Publisher arbeitet gerade an diesem Beitrag' using errcode = 'P0001';
  end if;

  eingabe_extern := new.extern_id;
  snap_zusatz := new.zusatz;
  snap_export := new.exportiert_am;
  new.von := old.von;
  new.created_at := old.created_at;
  new.extern_id := old.extern_id;
  new.versuch_am := old.versuch_am;
  new.konto_art := old.konto_art;

  if old.status in ('entwurf', 'abgelehnt', 'fehlgeschlagen') then
    if new.kanal_id is distinct from old.kanal_id then
      select * into k from public.posting_kanaele where id = new.kanal_id and aktiv;
      if k.id is null then
        raise exception 'Kanal nicht gefunden oder nicht aktiv' using errcode = 'P0001';
      end if;
      new.marke := k.marke;
      new.plattform_code := k.plattform_code;
      new.konto_art := k.konto_art;
    else
      new.marke := old.marke;
      new.plattform_code := old.plattform_code;
    end if;
    if new.geplant_fuer is null or new.geplant_fuer > now() + interval '400 days' then
      raise exception 'Der Termin fehlt oder liegt zu weit in der Zukunft' using errcode = 'P0001';
    end if;
    new.titel := left(btrim(coalesce(new.titel, '')), 300);
    new.text := left(coalesce(new.text, ''), 10000);
    new.medien := public.posting_medien_pruefen(coalesce(new.medien, '[]'::jsonb));
    new.zusatz := public.posting_zusatz_pruefen(coalesce(new.zusatz, '{}'::jsonb));
    new.exportiert_am := old.exportiert_am;
  else
    new.kanal_id := old.kanal_id;
    new.marke := old.marke;
    new.plattform_code := old.plattform_code;
    new.geplant_fuer := old.geplant_fuer;
    new.titel := old.titel;
    new.text := old.text;
    new.medien := old.medien;
    -- Snapchat: nach der Freigabe dürfen Metadaten und Exportzeit noch gesetzt werden.
    if old.plattform_code = 'snapchat' then
      new.zusatz := public.posting_zusatz_pruefen(coalesce(snap_zusatz, old.zusatz, '{}'::jsonb));
      new.exportiert_am := snap_export;
    else
      new.zusatz := old.zusatz;
      new.exportiert_am := old.exportiert_am;
    end if;
  end if;

  if new.freigabe = 'freigegeben' and old.freigabe is distinct from 'freigegeben' then
    if old.status not in ('entwurf', 'abgelehnt', 'fehlgeschlagen') then
      raise exception 'So lässt sich der Beitrag nicht freigeben' using errcode = 'P0001';
    end if;
    if starts_with(coalesce(new.text, ''), '[SLOT-BRIEF Cloud-Automatik]') then
      raise exception 'Slot-Brief ist noch kein fertiger Beitrag' using errcode = 'P0001';
    end if;
    if btrim(new.text) = '' and jsonb_array_length(new.medien) = 0 then
      raise exception 'Zum Freigeben braucht es einen Text oder ein Medium' using errcode = 'P0001';
    end if;
    select * into k from public.posting_kanaele where id = new.kanal_id;
    new.freigegeben_am := now();
    new.freigegeben_von := auth.uid();
    if k.veroeffentlichung = 'official_api' and k.automatisch and k.bestaetigt and k.aktiv then
      new.status := 'freigegeben';
    else
      new.status := 'manuell';
    end if;
  elsif new.freigabe = 'abgelehnt' and old.freigabe is distinct from 'abgelehnt' then
    if old.status in ('in_arbeit', 'veroeffentlicht') then
      raise exception 'Diesen Beitrag kann man nicht mehr ablehnen' using errcode = 'P0001';
    end if;
    new.status := 'abgelehnt';
    new.freigegeben_am := null;
    new.freigegeben_von := null;
  elsif new.freigabe = 'offen' and old.freigabe is distinct from 'offen' then
    if old.status not in ('abgelehnt', 'fehlgeschlagen', 'entwurf') then
      raise exception 'Zurück in den Entwurf geht nur vor dem Posten' using errcode = 'P0001';
    end if;
    new.status := 'entwurf';
    new.freigegeben_am := null;
    new.freigegeben_von := null;
  elsif old.status = 'fehlgeschlagen' and new.status = 'freigegeben' and old.freigabe = 'freigegeben' then
    select * into k from public.posting_kanaele where id = new.kanal_id;
    if k.veroeffentlichung = 'official_api' and k.automatisch and k.bestaetigt and k.aktiv then
      new.status := 'freigegeben';
    else
      new.status := 'manuell';
    end if;
    new.freigabe := 'freigegeben';
    new.freigegeben_am := old.freigegeben_am;
    new.freigegeben_von := old.freigegeben_von;
    new.ergebnis := '';
  elsif old.status in ('manuell', 'fehlgeschlagen', 'freigegeben') and new.status = 'manuell' and old.freigabe = 'freigegeben' then
    new.status := 'manuell';
    new.freigabe := 'freigegeben';
    new.freigegeben_am := old.freigegeben_am;
    new.freigegeben_von := old.freigegeben_von;
  elsif old.status in ('manuell', 'fehlgeschlagen', 'freigegeben') and new.status = 'veroeffentlicht' and old.freigabe = 'freigegeben' then
    new.status := 'veroeffentlicht';
    new.freigabe := 'freigegeben';
    if btrim(coalesce(eingabe_extern, '')) <> '' then
      new.extern_id := left(btrim(eingabe_extern), 200);
    end if;
    if btrim(coalesce(new.ergebnis, '')) = '' then
      new.ergebnis := 'Von Hand als veröffentlicht markiert.';
    end if;
  else
    new.status := old.status;
    new.freigabe := old.freigabe;
    new.freigegeben_am := old.freigegeben_am;
    new.freigegeben_von := old.freigegeben_von;
  end if;

  new.ergebnis := public.posting_ergebnis_sauber(new.ergebnis);
  return new;
end $fn$;


revoke all on function public.posting_beitrag_pruefen() from public, anon;
grant execute on function public.posting_beitrag_pruefen() to authenticated;

do $pruefung$
begin
  if to_regclass('public.posting_beitraege') is null then
    raise exception 'FEHLER: posting_beitraege fehlt (Migration 0023)';
  end if;
  if length('[SLOT-BRIEF Cloud-Automatik]') <> 28 then
    raise exception 'FEHLER: Slot-Brief-Marker hat nicht 28 Zeichen';
  end if;
  if not exists (
    select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'posting_beitrag_pruefen'
      and pg_get_functiondef(p.oid) like '%starts_with(coalesce(new.text%'
  ) then
    raise exception 'FEHLER: Slot-Brief-Prüfung nutzt starts_with nicht';
  end if;
  if exists (
    select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'posting_beitrag_pruefen'
      and pg_get_functiondef(p.oid) like '%left(coalesce(new.text, ''''), 27)%'
  ) then
    raise exception 'FEHLER: alte 27-Zeichen-Prüfung ist noch da';
  end if;
end $pruefung$;

commit;

-- >>> migrations/0032_bot_media_upload.sql
-- Content Factory, Migration 0032: Bot-Upload nach posting-medien und social-media
-- Einmalig im Supabase SQL-Editor des Projekts your Supabase project ausführen, nach 0031.
-- Danach 0032_selbsttest.sql (erwartet „ALLE PRUEFUNGEN BESTANDEN“).
--
-- Was sich ändert:
--  1. Das technische Konto darf unter bot/<marke>/ in posting-medien und social-media anlegen
--     und abgelehnte Bot-Dateien dort wieder löschen. Gründer behalten ihren eigenen Ordner
--     in posting-medien. Kein service_role.
--  2. Beide Buckets nehmen JPEG, PNG, WebP, GIF, MP4, MOV und WebM, höchstens 150 MB.
--     posting-medien bleibt privat, social-media bleibt öffentlich. social-media wird
--     angelegt, falls der Bucket auf einer frischen Datenbank noch fehlt.
--  3. Funktion bot_media_stand() liefert 32, solange die Regeln stehen.
--
-- Idempotent. Ändert content_posts und posting_beitraege nicht.

begin;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values
  ('posting-medien', 'posting-medien', false, 157286400, array[
    'image/jpeg', 'image/png', 'image/webp', 'image/gif',
    'video/mp4', 'video/quicktime', 'video/webm'
  ]),
  ('social-media', 'social-media', true, 157286400, array[
    'image/jpeg', 'image/png', 'image/webp', 'image/gif',
    'video/mp4', 'video/quicktime', 'video/webm'
  ])
on conflict (id) do update set
  public = excluded.public,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "posting_medien_bot_anlegen" on storage.objects;
create policy "posting_medien_bot_anlegen" on storage.objects for insert to authenticated
  with check (
    bucket_id = 'posting-medien'
    and (select public.ist_mitglied(array['technisch']))
    and (storage.foldername(name))[1] = 'bot'
    and (storage.foldername(name))[2] in ('brand-b', 'brand-c', 'brand-a')
  );

drop policy if exists "social_media_bot_anlegen" on storage.objects;
create policy "social_media_bot_anlegen" on storage.objects for insert to authenticated
  with check (
    bucket_id = 'social-media'
    and (select public.ist_mitglied(array['technisch']))
    and (storage.foldername(name))[1] = 'bot'
    and (storage.foldername(name))[2] in ('brand-b', 'brand-c', 'brand-a')
  );

drop policy if exists "posting_medien_bot_loeschen" on storage.objects;
create policy "posting_medien_bot_loeschen" on storage.objects for delete to authenticated
  using (
    bucket_id = 'posting-medien'
    and (select public.ist_mitglied(array['technisch']))
    and (storage.foldername(name))[1] = 'bot'
    and (storage.foldername(name))[2] in ('brand-b', 'brand-c', 'brand-a')
  );

drop policy if exists "social_media_bot_loeschen" on storage.objects;
create policy "social_media_bot_loeschen" on storage.objects for delete to authenticated
  using (
    bucket_id = 'social-media'
    and (select public.ist_mitglied(array['technisch']))
    and (storage.foldername(name))[1] = 'bot'
    and (storage.foldername(name))[2] in ('brand-b', 'brand-c', 'brand-a')
  );

drop policy if exists "social_media_bot_lesen" on storage.objects;
create policy "social_media_bot_lesen" on storage.objects for select to authenticated
  using (
    bucket_id = 'social-media'
    and (select public.ist_mitglied(array['gruender', 'technisch']))
  );

create or replace function public.bot_media_stand() returns integer
language plpgsql stable security invoker set search_path = public as $fn$
begin
  if not exists (
    select 1 from storage.buckets
    where id = 'posting-medien' and not public and file_size_limit >= 157286400
  ) then
    return 23;
  end if;
  if not exists (
    select 1 from storage.buckets
    where id = 'social-media' and public and file_size_limit >= 157286400
  ) then
    return 23;
  end if;
  if not exists (
    select 1 from pg_policies
    where schemaname = 'storage' and tablename = 'objects'
      and policyname = 'posting_medien_bot_anlegen'
  ) then
    return 23;
  end if;
  if not exists (
    select 1 from pg_policies
    where schemaname = 'storage' and tablename = 'objects'
      and policyname = 'social_media_bot_anlegen'
  ) then
    return 23;
  end if;
  if not exists (
    select 1 from pg_policies
    where schemaname = 'storage' and tablename = 'objects'
      and policyname = 'posting_medien_bot_loeschen'
  ) then
    return 23;
  end if;
  if not exists (
    select 1 from pg_policies
    where schemaname = 'storage' and tablename = 'objects'
      and policyname = 'social_media_bot_loeschen'
  ) then
    return 23;
  end if;
  return 32;
end $fn$;

revoke all on function public.bot_media_stand() from public, anon;
grant execute on function public.bot_media_stand() to authenticated;

commit;

-- >>> migrations/0033_posting_pipeline_sprache.sql
-- Content Factory, Migration 0033: Pipeline nach Freigabe, brand-b-Sprache bleibt wählbar
-- Einmalig im Supabase SQL-Editor des Projekts your Supabase project ausführen, nach 0027.
-- 0030 ist empfohlen (Spotlight/Story). Danach 0033_selbsttest.sql
-- (erwartet „ALLE PRUEFUNGEN BESTANDEN“).
--
-- Was sich ändert:
--  1. posting_beitrag_cms_pruefen setzt bei freigabe = freigegeben die Pipeline auf 'freigabe'.
--     Bisher blieb pipeline auf dem alten Wert, oft 'entwurf'.
--  2. brand-b darf sprache 'de' oder 'en' behalten, wenn sie gesetzt ist.
--     Nur leer oder NULL wird zu 'de'. brand-c bleibt Englisch.
--  3. Anzeige-Nachzug: freigegebene Beiträge mit anderer Pipeline bekommen pipeline = 'freigabe'.
--     status, freigabe und geplant_fuer bleiben unverändert. Es wird nichts veröffentlicht.
--
-- Idempotent. Ändert content_posts nicht. Freigabe bleibt Pflicht.

begin;

do $cms$
begin
  if not exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'posting_beitraege' and column_name = 'pipeline'
  ) then
    raise exception '0033 braucht die Pipeline-Spalte aus 0027';
  end if;

  if exists (
    select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'posting_beitrag_cms_pruefen'
  ) then
    execute $fn$
create or replace function public.posting_beitrag_cms_pruefen() returns trigger
language plpgsql set search_path = public as $body$
declare
  gruender boolean := public.ist_mitglied(array['gruender']);
  technik boolean := public.ist_mitglied(array['technisch']);
  editor boolean := auth.uid() is null and current_user in ('postgres', 'supabase_admin');
  sprache_soll text;
  formate text[] := array['Reel', 'Karussell', 'LinkedIn', 'Substack', 'Newsletter', 'TikTok', 'YouTube', 'X', 'Spotlight', 'Story'];
begin
  if tg_op = 'INSERT' then
    new.pipeline := 'entwurf';
    new.format := case when new.format = any (formate) then new.format else '' end;
    sprache_soll := 'de';
    new.sprache := case when new.sprache in ('de', 'en') then new.sprache else sprache_soll end;
    
    new.qc_notiz := left(btrim(coalesce(new.qc_notiz, '')), 1000);
    new.aenderung_notiz := left(btrim(coalesce(new.aenderung_notiz, '')), 1000);
    new.gruppe := left(btrim(coalesce(new.gruppe, '')), 80);
    if new.repost_nach_tagen is not null and (new.repost_nach_tagen < 1 or new.repost_nach_tagen > 365) then
      raise exception 'Repost-Abstand liegt zwischen 1 und 365 Tagen' using errcode = 'P0001';
    end if;
    if new.repost_von is not null and not exists (select 1 from public.posting_beitraege where id = new.repost_von) then
      raise exception 'Repost-Vorlage nicht gefunden' using errcode = 'P0001';
    end if;
    return new;
  end if;

  if editor then
    return new;
  end if;

  if technik and not gruender then
    new.pipeline := old.pipeline;
    new.format := old.format;
    new.sprache := old.sprache;
    new.qc_notiz := old.qc_notiz;
    new.aenderung_notiz := old.aenderung_notiz;
    new.gruppe := old.gruppe;
    new.repost_von := old.repost_von;
    new.repost_nach_tagen := old.repost_nach_tagen;
    return new;
  end if;

  if not gruender then
    raise exception 'Beiträge ändern nur Gründer' using errcode = '42501';
  end if;

  if old.status in ('entwurf', 'abgelehnt', 'fehlgeschlagen') then
    if new.pipeline not in ('entwurf', 'pruefung', 'freigabe') then
      raise exception 'Pipeline ist Entwurf, Prüfung oder Zur Freigabe' using errcode = 'P0001';
    end if;
    new.format := case when new.format = '' or new.format = any (formate) then new.format else old.format end;
    if new.sprache is null or btrim(new.sprache) = '' then
      new.sprache := 'de';
    elsif new.sprache not in ('de', 'en') then
      new.sprache := old.sprache;
    end if;
    new.qc_notiz := left(btrim(coalesce(new.qc_notiz, '')), 1000);
    new.aenderung_notiz := left(btrim(coalesce(new.aenderung_notiz, '')), 1000);
    new.gruppe := left(btrim(coalesce(new.gruppe, '')), 80);
    new.repost_von := old.repost_von;
    if new.repost_nach_tagen is not null and (new.repost_nach_tagen < 1 or new.repost_nach_tagen > 365) then
      raise exception 'Repost-Abstand liegt zwischen 1 und 365 Tagen' using errcode = 'P0001';
    end if;
  else
    new.pipeline := old.pipeline;
    new.format := old.format;
    new.sprache := old.sprache;
    new.qc_notiz := old.qc_notiz;
    new.aenderung_notiz := old.aenderung_notiz;
    new.gruppe := old.gruppe;
    new.repost_von := old.repost_von;
    if old.status = 'veroeffentlicht' then
      if new.repost_nach_tagen is not null and (new.repost_nach_tagen < 1 or new.repost_nach_tagen > 365) then
        raise exception 'Repost-Abstand liegt zwischen 1 und 365 Tagen' using errcode = 'P0001';
      end if;
    else
      new.repost_nach_tagen := old.repost_nach_tagen;
    end if;
  end if;

  -- Freigabe setzt die Pipeline auf Zur Freigabe. status und Termin bleiben Sache von 0023.
  if new.freigabe = 'freigegeben' then
    new.pipeline := 'freigabe';
  end if;
  return new;
end $body$;
    $fn$;
  end if;
end $cms$;

revoke all on function public.posting_beitrag_cms_pruefen() from public, anon;
grant execute on function public.posting_beitrag_cms_pruefen() to authenticated;

-- Nur die Anzeige-Pipeline. Kein Statuswechsel, keine neue Freigabe, kein Versand.
update public.posting_beitraege
   set pipeline = 'freigabe'
 where freigabe = 'freigegeben'
   and pipeline <> 'freigabe';

commit;

-- >>> migrations/0034_cloud_automatik_lauf_sichtbar.sql
-- Content Factory, Migration 0034: Cloud-Lauf schon beim Start sichtbar
-- Einmalig im Supabase SQL-Editor des Projekts your Supabase project ausführen, nach 0028.
-- Danach 0034_selbsttest.sql (erwartet „ALLE PRUEFUNGEN BESTANDEN“).
--
-- Was sich ändert:
--  1. cloud_automatik_laeufe.status darf zusätzlich 'laeuft' sein.
--  2. Das technische Konto und die Gründer dürfen denselben Lauf am Ende aktualisieren.
--     Ohne Update bliebe ein bei 300 Sekunden abgebrochener Lauf unsichtbar oder ewig auf laeuft.
--
-- Idempotent. Ändert posting_beitraege, content_posts und den Publisher nicht.
-- Ohne 0034 schreibt der Cloud-Lauf weiter nur am Ende, wie nach 0028.

begin;

alter table public.cloud_automatik_laeufe drop constraint if exists cloud_automatik_laeufe_status_check;
alter table public.cloud_automatik_laeufe
  add constraint cloud_automatik_laeufe_status_check
  check (status in ('ok', 'warnung', 'fehler', 'laeuft'));

drop policy if exists cloud_automatik_laeufe_aendern on public.cloud_automatik_laeufe;
create policy cloud_automatik_laeufe_aendern on public.cloud_automatik_laeufe for update to authenticated
  using ((select public.ist_mitglied(array['technisch', 'gruender'])))
  with check ((select public.ist_mitglied(array['technisch', 'gruender'])));

grant select, insert, update on public.cloud_automatik_laeufe to authenticated;

commit;

-- >>> migrations/0035_content_ideen.sql
-- Content Factory, Migration 0035: Content- und Reel-Ideen
-- Einmalig im Supabase SQL-Editor des Projekts your Supabase project ausführen, nach 0032.
-- Diese Datei nimmt 0035. PR #85 nutzt 0033 und 0034; 0035 hier ist die Ideen-Tabelle.
--
-- Was sich ändert:
--  1. Tabelle content_ideen: zentrale Ideen für Reels, Karussells, Texte und Newsletter.
--  2. Zugriff wie beim CMS: Gründer und technisches Konto. Mitarbeiter sehen nichts.
--     Lesen und Anlegen dürfen beide (Bots legen Ideen an). Ändern dürfen beide,
--     Löschen nur Gründer (wie posting_beitraege).
--  3. Kein Realtime. Die Seite /ideen lädt beim Öffnen und nach jeder Änderung.
--
-- Idempotent. Ändert content_posts und posting_* nicht.

begin;

create table if not exists public.content_ideen (
  id            bigint generated always as identity primary key,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  marke         text not null check (marke ~ '^[a-z0-9][a-z0-9-]{0,38}$'),
  format        text not null check (format in ('reel_filmen', 'reel_animiert', 'karussell', 'text_post', 'newsletter', 'sonstiges')),
  status        text not null default 'neu' check (status in ('neu', 'will_filmen', 'in_produktion', 'umgesetzt', 'verworfen')),
  titel         text not null check (length(btrim(titel)) > 0),
  hook          text not null default '',
  skript        text not null default '',
  quelle        text not null default '',
  erstellt_von  text not null default 'Team',
  prioritaet    text not null default 'normal' check (prioritaet in ('hoch', 'normal', 'niedrig')),
  notiz         text not null default ''
);

create index if not exists content_ideen_marke_status_prio_idx
  on public.content_ideen (marke, status, prioritaet, created_at desc);
create index if not exists content_ideen_format_status_idx
  on public.content_ideen (format, status);

comment on table public.content_ideen is
  'Content- und Reel-Ideen für /ideen. Marke, Format, Status, Hook und Skript.';

drop trigger if exists trg_content_ideen_updated_at on public.content_ideen;
create trigger trg_content_ideen_updated_at before update on public.content_ideen
  for each row execute function public.set_updated_at();

alter table public.content_ideen enable row level security;

drop policy if exists content_ideen_lesen on public.content_ideen;
create policy content_ideen_lesen on public.content_ideen for select to authenticated
  using ((select public.ist_mitglied()));
drop policy if exists content_ideen_anlegen on public.content_ideen;
create policy content_ideen_anlegen on public.content_ideen for insert to authenticated
  with check ((select public.ist_mitglied()));
drop policy if exists content_ideen_aendern on public.content_ideen;
create policy content_ideen_aendern on public.content_ideen for update to authenticated
  using ((select public.ist_mitglied()))
  with check ((select public.ist_mitglied()));
drop policy if exists content_ideen_loeschen on public.content_ideen;
create policy content_ideen_loeschen on public.content_ideen for delete to authenticated
  using ((select public.ist_mitglied(array['gruender'])));

revoke all on public.content_ideen from anon, public, authenticated;
grant select, insert, update, delete on public.content_ideen to authenticated;

do $seq$
declare s text;
begin
  s := pg_get_serial_sequence('public.content_ideen', 'id');
  if s is not null then
    execute format('revoke all on sequence %s from anon, public', s);
    execute format('grant usage, select on sequence %s to authenticated', s);
  end if;
end $seq$;

do $pruefung$
begin
  if to_regclass('public.content_ideen') is null then
    raise exception 'FEHLER: content_ideen fehlt';
  end if;
  if not (select relrowsecurity from pg_class where oid = 'public.content_ideen'::regclass) then
    raise exception 'FEHLER: RLS auf content_ideen ist aus';
  end if;
end
$pruefung$;

commit;

-- >>> migrations/0036_instagram_trial_reels.sql
-- Content Factory, Migration 0036: Instagram Trial Reels im Zusatz
-- Einmalig im Supabase SQL-Editor des Projekts your Supabase project ausführen, nach 0030.
-- Danach 0036_selbsttest.sql (erwartet „ALLE PRUEFUNGEN BESTANDEN“).
--
-- Warum: posting_zusatz_pruefen aus 0030 erlaubt nur Textfelder
-- (subreddit, board_id, publication_id, privacy, snap_*). trial_reel (Boolean)
-- und trial_params (Objekt) würden sonst mit „Unbekanntes Zusatzfeld“ oder
-- „Zusatzfelder sind Text“ abgelehnt. Ohne diese Datei kann das CMS die
-- Trial-Reel-Kennzeichnung nicht speichern.
--
-- Was sich ändert:
--  1. posting_zusatz_pruefen erlaubt zusätzlich trial_reel (Boolean),
--     trial_graduation_strategy (MANUAL oder SS_PERFORMANCE) und
--     trial_params (Objekt mit graduation_strategy).
--  2. Die bisherigen Textfelder bleiben unverändert.
--
-- Idempotent. Ändert content_posts nicht. Kein service_role.
-- Diese Datei nicht aus einem Agentenlauf gegen die Live-Datenbank ausführen.

begin;

create or replace function public.posting_zusatz_pruefen(z jsonb) returns jsonb
language plpgsql stable set search_path = public as $fn$
declare k text; v text; n int := 0;
  erlaubt text[] := array[
    'subreddit', 'board_id', 'publication_id', 'privacy',
    'snap_typ', 'snap_tags', 'snap_link', 'snap_sound',
    'trial_reel', 'trial_graduation_strategy', 'trial_params'
  ];
  max_len int;
  strategie text;
  params jsonb;
begin
  if z is null or z = 'null'::jsonb then return '{}'::jsonb; end if;
  if jsonb_typeof(z) <> 'object' then
    raise exception 'Zusatz muss ein Objekt sein' using errcode = 'P0001';
  end if;
  if z ?| array['token', 'passwort', 'secret', 'api_key', 'authorization', 'bearer', 'service_role'] then
    raise exception 'In den Zusatz gehören keine Zugangsdaten' using errcode = 'P0001';
  end if;
  for k in select jsonb_object_keys(z) loop
    n := n + 1;
    if n > 16 then raise exception 'Zu viele Zusatzfelder' using errcode = 'P0001'; end if;
    if not (k = any (erlaubt)) then
      raise exception 'Unbekanntes Zusatzfeld' using errcode = 'P0001';
    end if;
    if k = 'trial_reel' then
      if jsonb_typeof(z -> k) <> 'boolean' then
        raise exception 'trial_reel ist wahr oder falsch' using errcode = 'P0001';
      end if;
      continue;
    end if;
    if k = 'trial_params' then
      params := z -> k;
      if jsonb_typeof(params) <> 'object' then
        raise exception 'trial_params muss ein Objekt sein' using errcode = 'P0001';
      end if;
      if exists (
        select 1 from jsonb_object_keys(params) as pk(name)
        where pk.name <> 'graduation_strategy'
      ) then
        raise exception 'trial_params kennt nur graduation_strategy' using errcode = 'P0001';
      end if;
      if params ? 'graduation_strategy' then
        if jsonb_typeof(params -> 'graduation_strategy') <> 'string' then
          raise exception 'Instagram Trial Reels erlauben als graduation_strategy nur MANUAL oder SS_PERFORMANCE' using errcode = 'P0001';
        end if;
        strategie := upper(btrim(params ->> 'graduation_strategy'));
        if strategie <> '' and strategie not in ('MANUAL', 'SS_PERFORMANCE') then
          raise exception 'Instagram Trial Reels erlauben als graduation_strategy nur MANUAL oder SS_PERFORMANCE' using errcode = 'P0001';
        end if;
      end if;
      continue;
    end if;
    if jsonb_typeof(z -> k) <> 'string' then
      raise exception 'Zusatzfelder sind Text' using errcode = 'P0001';
    end if;
    v := z ->> k;
    max_len := case when k = 'snap_tags' then 240 when k = 'snap_link' then 300 else 120 end;
    if char_length(v) > max_len or v ~ '[[:cntrl:]]' then
      raise exception 'Zusatzfeld ist zu lang' using errcode = 'P0001';
    end if;
    if k = 'snap_typ' and v <> '' and v not in ('spotlight', 'story') then
      raise exception 'Snapchat-Typ ist Spotlight oder Story' using errcode = 'P0001';
    end if;
    if k = 'snap_link' and v <> '' and v !~ '^https://' then
      raise exception 'Snapchat-Link nur als https' using errcode = 'P0001';
    end if;
    if k = 'trial_graduation_strategy' and v <> '' then
      strategie := upper(btrim(v));
      if strategie not in ('MANUAL', 'SS_PERFORMANCE') then
        raise exception 'Instagram Trial Reels erlauben als graduation_strategy nur MANUAL oder SS_PERFORMANCE' using errcode = 'P0001';
      end if;
    end if;
  end loop;
  return z;
end $fn$;

revoke all on function public.posting_zusatz_pruefen(jsonb) from public, anon;
grant execute on function public.posting_zusatz_pruefen(jsonb) to authenticated;

commit;
