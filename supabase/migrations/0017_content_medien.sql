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
