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
