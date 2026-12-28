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
