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
