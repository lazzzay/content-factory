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
