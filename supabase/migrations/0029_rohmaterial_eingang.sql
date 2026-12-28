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
