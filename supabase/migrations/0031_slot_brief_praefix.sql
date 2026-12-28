-- Content Factory, Migration 0031: Slot-Brief-Präfix der Cloud-Automatik
-- Einmalig im Supabase SQL-Editor des Projekts your Supabase project ausführen, nach 0028 und 0030.
-- Danach 0031_selbsttest.sql (erwartet „ALLE PRUEFUNGEN BESTANDEN“).
--
-- Ursache der HTTP-403 beim Anlegen der Slot-Briefe:
-- '[SLOT-BRIEF Cloud-Automatik]' ist 28 Zeichen lang. Die Prüfung in 0028/0030
-- verglich left(text, 27) mit dem ganzen Marker. left(..., 27) liefert
-- '[SLOT-BRIEF Cloud-Automatik' ohne schließende Klammer, der Vergleich schlug
-- deshalb immer fehl. Das technische Konto bekam „Das technische Konto legt nur
-- Slot-Briefe der Cloud-Automatik an“ (42501 → HTTP 403). Dieselbe Off-by-one-
-- Prüfung ließ Slot-Briefe außerdem zur Freigabe zu, weil der Gleichheitsvergleich
-- nie wahr wurde.
--
-- Was sich ändert:
--  1. posting_beitrag_pruefen prüft das Präfix mit starts_with, Länge 28.
--  2. Freigabe eines Slot-Briefs bleibt gesperrt, jetzt zuverlässig.
--  3. cloud_automatik_stand() bleibt 28, solange die Slot-Regel da ist.
--
-- Idempotent. Ändert content_posts nicht. Kein service_role. Freigabe bleibt Pflicht.
-- Nach 0031 0028 und 0030 nur erneut ausführen, wenn deren Dateien schon starts_with
-- enthalten. Die Dateien in diesem Stand tun das.

begin;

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

do $pruefung$
begin
  if to_regclass('public.posting_beitraege') is null then
    raise exception 'FEHLER: posting_beitraege fehlt (Migration 0023)';
  end if;
  if length('[SLOT-BRIEF Cloud-Automatik]') <> 28 then
    raise exception 'FEHLER: Slot-Brief-Marker hat nicht 28 Zeichen';
  end if;
  if not exists (
    select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'posting_beitrag_pruefen'
      and pg_get_functiondef(p.oid) like '%starts_with(coalesce(new.text%'
  ) then
    raise exception 'FEHLER: Slot-Brief-Prüfung nutzt starts_with nicht';
  end if;
  if exists (
    select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'posting_beitrag_pruefen'
      and pg_get_functiondef(p.oid) like '%left(coalesce(new.text, ''''), 27)%'
  ) then
    raise exception 'FEHLER: alte 27-Zeichen-Prüfung ist noch da';
  end if;
end $pruefung$;

commit;
