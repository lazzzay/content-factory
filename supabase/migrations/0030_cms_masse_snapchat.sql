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
