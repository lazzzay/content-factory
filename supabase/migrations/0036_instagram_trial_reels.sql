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
