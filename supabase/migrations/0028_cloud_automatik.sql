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
