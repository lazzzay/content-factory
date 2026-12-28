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
