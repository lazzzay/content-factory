-- Content Factory, Migration 0018: Content-Seite härten (Sicherheitsprüfung von PR #55, 07.12.2026)
--
-- ZUERST LESEN, REIHENFOLGE: Erst die neuen Skripte aus werkzeuge/inhalte-sync auf den Mac kopieren (alle *.mjs, auch
-- wuensche.mjs und sperren.mjs), dann diese Migration ausführen. Nie umgekehrt. Bei den früheren Migrationen hieß es
-- meist: erst die Migration, dann der Rest. Hier ist es andersherum.
-- Die neuen Skripte erkennen an content_stand(), ob 0018 läuft, und arbeiten davor wie bisher. Die alten Skripte melden
-- einen Wunsch direkt von offen auf erledigt. Das lehnt die Datenbank ab jetzt ab: Der Post wäre verschoben, der Wunsch
-- bliebe offen, und der Mac versuchte es alle 2 Minuten erneut.
--
-- DANACH GILT: 0016_content.sql und 0017_content_medien.sql nicht mehr ausführen. Beide nennen sich idempotent, drehen
-- diese Härtung aber zurück (alter Trigger ohne feste Statuswechsel, Regeln „for all“ mit der festen Adresse,
-- Löschrecht auf content_posts), und 0017_selbsttest.sql meldet danach trotzdem „ALLE PRUEFUNGEN BESTANDEN“.
-- Falls es doch passiert ist: sofort diese Datei und danach 0018_selbsttest.sql erneut ausführen. Bis dahin meldet
-- content_stand() 17 statt 18, und der Mac setzt Wünsche wie vor 0018 um, ohne sie zu belegen.
--
-- Einmalig im Supabase SQL-Editor des Projekts your Supabase project ausführen, nach 0017. Idempotent.
-- Danach direkt 0018_selbsttest.sql ausführen. Er ersetzt 0017_selbsttest.sql (der endet ab jetzt mit einem Fehler,
-- weil er einen Wunsch direkt von offen auf erledigt meldet). 0016_selbsttest.sql besteht weiter.
--
-- Was sich ändert:
--  1. Neuer Status in_arbeit für Verschiebe-Wünsche. Der Mac belegt einen Wunsch, bevor er ihn umsetzt. Ab dann lässt
--     er sich auf der Seite nicht mehr zurücknehmen. Bisher konnte ein zurückgenommener Wunsch trotzdem umgesetzt werden.
--  2. Feste Statuswechsel, alles andere lehnt die Datenbank ab:
--       offen nach zurueckgenommen              Gründer und technisches Konto
--       offen nach in_arbeit                    nur technisches Konto (der Mac belegt den Wunsch)
--       in_arbeit nach erledigt, fehler, offen  nur technisches Konto (offen: der Planer ist beschäftigt)
--       erledigt nach fehler                    nur technisches Konto (der Planer hat den Termin nachträglich überschrieben)
--       fehler nach zurueckgenommen             Gründer und technisches Konto (Knopf „Verstanden“)
--       offen nach erledigt, fehler             nur technisches Konto und nur, solange content_stand() 17 meldet
--                                               (Härtung beschädigt, der Mac arbeitet dann ohne Belegen, siehe 8.)
--     Das Feld ergebnis schreibt nur das technische Konto. erledigt_am setzt immer die Datenbank.
--     Im SQL-Editor gelten die Wechsel des technischen Kontos, damit sich ein hängender Wunsch abschließen lässt.
--  3. Je Post höchstens ein Wunsch in offen oder in_arbeit (bisher nur offen).
--  4. neue_zeit wird beim Eintragen auf die volle Minute gekürzt. Sekundenbruchteile ergaben in den Planer-Dateien
--     einen unlesbaren Termin, der Post fiel still aus.
--  5. Obergrenze: Ein Konto ohne Rolle gruender (also das technische Konto) trägt höchstens 10 Wünsche in 60 Minuten
--     ein. Zurückgenommene zählen mit.
--  6. Rechte: Wünsche lassen sich nicht löschen, auch nicht über den Post (Fremdschlüssel auf „on delete restrict“,
--     kein DELETE und kein TRUNCATE auf beiden Tabellen). content_posts schreibt nur noch das technische Konto,
--     Gründer lesen. So kann niemand im Browser einen gesperrten Post auf verschiebbar setzen.
--     Je Befehl eine eigene Zugriffsregel statt „for all“. Der SQL-Editor bleibt wie überall außen vor.
--  7. Das technische Konto wird in den Regeln dieser beiden Tabellen und des Buckets content-medien über seine Rolle
--     in mitglieder erkannt, nicht mehr über die feste Adresse. So sperrt aktiv = false dort auch dieses Konto.
--     Access is limited to active members.
--  8. Funktion content_stand() liefert 18, solange diese Härtung intakt ist, sonst 17. Das Skript belegt Wünsche nur
--     bei einem Wert ab 18. Bei 17 oder fehlender Funktion arbeitet es wie vor 0018 und schließt direkt ab. Der
--     Trigger passt dazu: Nur bei 17 nimmt er den direkten Abschluss vom technischen Konto an. So bleibt nach einem
--     versehentlichen 0016 oder 0017 kein Wunsch hängen, bis 0018 erneut gelaufen ist.
--
-- Nicht Teil der Datenbank, aber dazu gehörig: Notbremse über sync_status (quelle = 'inhalte:stopp'), Lauf-Lock und
-- Höchstzahl je Lauf im Skript, see the setup notes in README.md.

begin;

-- 1. Status in_arbeit, je Post höchstens ein laufender Wunsch
alter table public.content_wuensche drop constraint if exists content_wuensche_status_check;
alter table public.content_wuensche add constraint content_wuensche_status_check
  check (status in ('offen', 'in_arbeit', 'erledigt', 'fehler', 'zurueckgenommen'));

drop index if exists public.content_wuensche_offen_idx;
create unique index if not exists content_wuensche_laufend_idx on public.content_wuensche (post_id)
  where status in ('offen', 'in_arbeit');

-- 2. Ein Post mit Wünschen lässt sich nicht löschen: Der Verlauf ginge sonst über die Kaskade mit verloren
do $do$
declare c record;
begin
  for c in select conname from pg_constraint
            where conrelid = 'public.content_wuensche'::regclass and confrelid = 'public.content_posts'::regclass
              and contype = 'f' and confdeltype <> 'r' loop
    execute format('alter table public.content_wuensche drop constraint %I', c.conname);
  end loop;
  if not exists (select 1 from pg_constraint
                  where conrelid = 'public.content_wuensche'::regclass and confrelid = 'public.content_posts'::regclass
                    and contype = 'f') then
    alter table public.content_wuensche add constraint content_wuensche_post_id_fkey
      foreign key (post_id) references public.content_posts(id) on delete restrict;
  end if;
end $do$;

-- 3. Prüfung beim Eintragen und Ändern. Läuft weiter mit den Rechten des Aufrufers (security invoker): Wer den Post
-- nicht sehen darf, kann auch keinen Wunsch dazu eintragen.
create or replace function public.content_wunsch_pruefen() returns trigger
language plpgsql set search_path = public as $fn$
declare
  p        record;
  gruender boolean := public.ist_mitglied(array['gruender']);
  -- Technisches Konto über die Rolle in mitglieder, nicht über die Adresse: aktiv = false sperrt es.
  -- Ohne Anmeldung über die Schnittstelle (SQL-Editor) gelten dieselben Wechsel, damit sich ein hängender Wunsch
  -- von Hand abschließen lässt. Über die Schnittstelle läuft jede Anfrage als anon oder authenticated.
  technik  boolean := public.ist_mitglied(array['technisch'])
                      or (auth.uid() is null and current_user not in ('anon', 'authenticated'));
  erlaubt  boolean;
  n        int;
begin
  if tg_op = 'INSERT' then
    select id, aktiv, verschiebbar, sperrgrund, geplant_fuer into p from public.content_posts where id = new.post_id;
    if p.id is null then raise exception 'Post nicht gefunden' using errcode = 'P0001'; end if;
    if not p.aktiv or not p.verschiebbar then
      raise exception 'Dieser Post lässt sich nicht verschieben: %', coalesce(nullif(p.sperrgrund, ''), 'nicht mehr in der Quelle') using errcode = 'P0001';
    end if;
    -- Volle Minute, in UTC gerechnet, damit die Zeitzone der Sitzung keine Rolle spielt
    new.neue_zeit := date_trunc('minute', new.neue_zeit, 'UTC');
    if new.neue_zeit < now() + interval '5 minutes' then
      raise exception 'Die neue Zeit muss mindestens 5 Minuten in der Zukunft liegen' using errcode = 'P0001';
    end if;
    if new.neue_zeit > now() + interval '400 days' then
      raise exception 'Die neue Zeit liegt zu weit in der Zukunft' using errcode = 'P0001';
    end if;
    -- Obergrenze für Konten ohne Rolle gruender. Die Sperre je Konto verhindert, dass gleichzeitige Anfragen
    -- einzeln unter der Grenze bleiben und zusammen darüber liegen.
    if auth.uid() is not null and not gruender then
      perform pg_advisory_xact_lock(hashtextextended('content_wuensche:' || auth.uid()::text, 0));
      select count(*) into n from public.content_wuensche
       where von = auth.uid() and created_at > now() - interval '60 minutes';
      if n >= 10 then
        raise exception 'Zu viele Verschiebe-Wünsche: Dieses Konto darf höchstens 10 in 60 Minuten eintragen. Mehr nur nach Absprache mit einem Gründer.' using errcode = 'P0001';
      end if;
    end if;
    new.status := 'offen';
    new.ergebnis := '';
    new.erledigt_am := null;
    new.alte_zeit := p.geplant_fuer;
    new.von := auth.uid();
    new.von_name := coalesce((select m.name from public.mitglieder m where m.user_id = auth.uid()), '');
    new.created_at := now();
  else
    -- Ändern: Post, Zeit und Herkunft bleiben, nur Status und Ergebnis dürfen sich ändern
    new.post_id := old.post_id; new.neue_zeit := old.neue_zeit; new.alte_zeit := old.alte_zeit;
    new.von := old.von; new.von_name := old.von_name; new.created_at := old.created_at;
    if new.status is distinct from old.status then
      erlaubt := case
        when old.status = 'offen'     and new.status = 'zurueckgenommen'                then gruender or technik
        when old.status = 'offen'     and new.status = 'in_arbeit'                      then technik
        when old.status = 'in_arbeit' and new.status in ('erledigt', 'fehler', 'offen') then technik
        when old.status = 'erledigt'  and new.status = 'fehler'                         then technik
        when old.status = 'fehler'    and new.status = 'zurueckgenommen'                then gruender or technik
        -- Meldet content_stand() 17 (Härtung beschädigt), arbeitet der Mac wie vor 0018 ohne Belegen und schließt
        -- direkt ab. Das muss dann durchgehen, sonst wäre der Post verschoben und der Wunsch bliebe offen.
        when old.status = 'offen'     and new.status in ('erledigt', 'fehler')          then technik and public.content_stand() < 18
        else false end;
      if not coalesce(erlaubt, false) then
        raise exception 'Dieser Statuswechsel ist nicht erlaubt: % nach %', old.status, new.status using errcode = 'P0001';
      end if;
      -- Den Zeitpunkt setzt immer die Datenbank, nie der Aufrufer
      new.erledigt_am := case when new.status in ('erledigt', 'fehler', 'zurueckgenommen') then now() end;
      -- Das Ergebnis schreibt nur der Mac. Beim Zurücknehmen bleibt stehen, was er zuletzt gemeldet hat.
      if not technik then new.ergebnis := old.ergebnis; end if;
    else
      new.erledigt_am := old.erledigt_am;
      if new.ergebnis is distinct from old.ergebnis and not technik then
        raise exception 'Das Ergebnis eines Wunsches trägt nur das technische Konto ein' using errcode = 'P0001';
      end if;
    end if;
  end if;
  return new;
end $fn$;

drop trigger if exists trg_content_wuensche_pruefen on public.content_wuensche;
create trigger trg_content_wuensche_pruefen before insert or update on public.content_wuensche
  for each row execute function public.content_wunsch_pruefen();

-- 4. Zugriffsregeln und Rechte. Erst alles entziehen, dann gezielt vergeben: Mit den Standardrechten von Supabase
-- hätten anon und authenticated sonst auch DELETE und TRUNCATE.
-- content_wuensche: Gründer und technisches Konto lesen, tragen ein und ändern. Niemand löscht.
alter table public.content_wuensche enable row level security;
drop policy if exists "crm_mitglieder_content_wuensche" on public.content_wuensche;
drop policy if exists "content_wuensche_lesen" on public.content_wuensche;
create policy "content_wuensche_lesen" on public.content_wuensche for select to authenticated
  using ((select public.ist_mitglied(array['gruender', 'technisch'])));
drop policy if exists "content_wuensche_anlegen" on public.content_wuensche;
create policy "content_wuensche_anlegen" on public.content_wuensche for insert to authenticated
  with check ((select public.ist_mitglied(array['gruender', 'technisch'])));
drop policy if exists "content_wuensche_aendern" on public.content_wuensche;
create policy "content_wuensche_aendern" on public.content_wuensche for update to authenticated
  using ((select public.ist_mitglied(array['gruender', 'technisch'])))
  with check ((select public.ist_mitglied(array['gruender', 'technisch'])));

revoke all on public.content_wuensche from public, anon, authenticated;
grant select, insert, update on public.content_wuensche to authenticated;

-- content_posts: Gründer und technisches Konto lesen, nur das technische Konto (Abgleich-Skript) schreibt.
-- Niemand löscht: Das Skript blendet nur aus (aktiv = false).
alter table public.content_posts enable row level security;
drop policy if exists "crm_mitglieder_content_posts" on public.content_posts;
drop policy if exists "content_posts_lesen" on public.content_posts;
create policy "content_posts_lesen" on public.content_posts for select to authenticated
  using ((select public.ist_mitglied(array['gruender', 'technisch'])));
drop policy if exists "content_posts_anlegen" on public.content_posts;
create policy "content_posts_anlegen" on public.content_posts for insert to authenticated
  with check ((select public.ist_mitglied(array['technisch'])));
drop policy if exists "content_posts_aendern" on public.content_posts;
create policy "content_posts_aendern" on public.content_posts for update to authenticated
  using ((select public.ist_mitglied(array['technisch'])))
  with check ((select public.ist_mitglied(array['technisch'])));

revoke all on public.content_posts from public, anon, authenticated;
grant select, insert, update on public.content_posts to authenticated;

-- 5. Bucket content-medien: lesen Gründer und technisches Konto, schreiben nur das technische Konto
drop policy if exists "content_medien_lesen" on storage.objects;
create policy "content_medien_lesen" on storage.objects for select to authenticated
  using (bucket_id = 'content-medien' and (select public.ist_mitglied(array['gruender', 'technisch'])));

drop policy if exists "content_medien_anlegen" on storage.objects;
create policy "content_medien_anlegen" on storage.objects for insert to authenticated
  with check (bucket_id = 'content-medien' and (select public.ist_mitglied(array['technisch'])));

drop policy if exists "content_medien_aendern" on storage.objects;
create policy "content_medien_aendern" on storage.objects for update to authenticated
  using (bucket_id = 'content-medien' and (select public.ist_mitglied(array['technisch'])))
  with check (bucket_id = 'content-medien' and (select public.ist_mitglied(array['technisch'])));

drop policy if exists "content_medien_loeschen" on storage.objects;
create policy "content_medien_loeschen" on storage.objects for delete to authenticated
  using (bucket_id = 'content-medien' and (select public.ist_mitglied(array['technisch'])));

-- 6. Stand der Content-Migrationen. Das Skript fragt ihn per rpc ab und belegt Wünsche nur bei einem Wert ab 18.
-- Fehlt die Funktion, lief 0018 noch nie. 18 heißt: Die Härtung ist intakt. 17 heißt: 0018 lief, aber etwas davon
-- fehlt wieder, zum Beispiel weil 0016 oder 0017 danach noch einmal ausgeführt wurde. Geprüft wird, was diese beiden
-- zurückdrehen und was das Belegen braucht:
--   a. Der Trigger an content_wuensche ist an und ruft eine Prüfung, die in_arbeit kennt (die aus 0017 kennt es nicht).
--   b. Der eindeutige Index für laufende Wünsche (offen oder in_arbeit) ist da.
--   c. RLS ist auf beiden Tabellen an, und keine Regel gilt „for all“ (so legen 0016 und 0017 ihre Regeln an).
--   d. anon und authenticated haben auf beiden Tabellen kein DELETE und kein TRUNCATE.
-- Alles Weitere (Fremdschlüssel, feste Adresse, Bucket, jeder einzelne Wechsel) prüft 0018_selbsttest.sql.
-- Bewusst security invoker, nicht security definer: Die Funktion liest nur Systemkataloge, die jede Rolle lesen darf,
-- und fragt Rechte mit festem Rollennamen ab. Das Ergebnis hängt also nicht vom Aufrufer ab, und Besitzerrechte
-- bräuchte sie für nichts davon. Der search_path ist leer, jeder Name steht mit Schema da. Nach außen geht nur die
-- Zahl, nicht der Grund. Fehlt eine der Tabellen, ergibt jede Abfrage NULL und damit 17, kein Fehler.
create or replace function public.content_stand() returns integer
language sql stable security invoker set search_path = '' as $fn$
  select case when
        exists (select 1 from pg_catalog.pg_trigger t join pg_catalog.pg_proc p on p.oid = t.tgfoid
                 where t.tgrelid = pg_catalog.to_regclass('public.content_wuensche')
                   and t.tgname = 'trg_content_wuensche_pruefen' and not t.tgisinternal and t.tgenabled in ('O', 'A')
                   and p.prosrc like '%in_arbeit%')
    and exists (select 1 from pg_catalog.pg_index i
                 where i.indexrelid = pg_catalog.to_regclass('public.content_wuensche_laufend_idx')
                   and i.indrelid = pg_catalog.to_regclass('public.content_wuensche')
                   and i.indisunique and i.indisvalid
                   and pg_catalog.pg_get_expr(i.indpred, i.indrelid) like '%in_arbeit%')
    and (select count(*) from pg_catalog.pg_class c
          where c.oid in (pg_catalog.to_regclass('public.content_wuensche'), pg_catalog.to_regclass('public.content_posts'))
            and c.relrowsecurity) = 2
    and not exists (select 1 from pg_catalog.pg_policy r
                     where r.polrelid in (pg_catalog.to_regclass('public.content_wuensche'), pg_catalog.to_regclass('public.content_posts'))
                       and r.polcmd = '*')
    and not pg_catalog.has_table_privilege('authenticated'::pg_catalog.name, pg_catalog.to_regclass('public.content_wuensche')::pg_catalog.oid, 'DELETE, TRUNCATE')
    and not pg_catalog.has_table_privilege('authenticated'::pg_catalog.name, pg_catalog.to_regclass('public.content_posts')::pg_catalog.oid, 'DELETE, TRUNCATE')
    and not pg_catalog.has_table_privilege('anon'::pg_catalog.name, pg_catalog.to_regclass('public.content_wuensche')::pg_catalog.oid, 'DELETE, TRUNCATE')
    and not pg_catalog.has_table_privilege('anon'::pg_catalog.name, pg_catalog.to_regclass('public.content_posts')::pg_catalog.oid, 'DELETE, TRUNCATE')
  then 18 else 17 end
$fn$;
revoke all on function public.content_stand() from public, anon;
grant execute on function public.content_stand() to authenticated;

comment on table public.content_wuensche is 'Content-Seite: Verschiebe-Wünsche. Umgesetzt werden sie auf Brand A'' Mac von werkzeuge/inhalte-sync, in der jeweiligen Quelle. Statuswechsel und Obergrenze prüft content_wunsch_pruefen (Migration 0018).';

-- Selbstprüfung: bricht ab, wenn etwas fehlt oder ein Recht zu viel da ist
do $pruefung$
declare t text; r text;
begin
  if not exists (select 1 from pg_constraint where conrelid = 'public.content_wuensche'::regclass and contype = 'c'
                 and pg_get_constraintdef(oid) like '%in_arbeit%') then
    raise exception 'FEHLER: Status in_arbeit fehlt in content_wuensche';
  end if;
  if exists (select 1 from pg_constraint where conrelid = 'public.content_wuensche'::regclass and contype = 'c'
             and pg_get_constraintdef(oid) like '%zurueckgenommen%' and pg_get_constraintdef(oid) not like '%in_arbeit%') then
    raise exception 'FEHLER: Eine alte Statusprüfung auf content_wuensche lässt in_arbeit nicht zu';
  end if;
  if to_regclass('public.content_wuensche_offen_idx') is not null
     or not exists (select 1 from pg_index where indexrelid = to_regclass('public.content_wuensche_laufend_idx') and indisunique) then
    raise exception 'FEHLER: eindeutiger Index für laufende Wünsche fehlt, oder der alte Index ist noch da';
  end if;
  if (select count(*) filter (where confdeltype = 'r') <> 1 or count(*) <> 1 from pg_constraint
       where conrelid = 'public.content_wuensche'::regclass and confrelid = 'public.content_posts'::regclass and contype = 'f') then
    raise exception 'FEHLER: Fremdschlüssel content_wuensche.post_id steht nicht auf „on delete restrict“';
  end if;
  if not exists (select 1 from pg_trigger where tgrelid = 'public.content_wuensche'::regclass and tgname = 'trg_content_wuensche_pruefen' and tgenabled in ('O', 'A')) then
    raise exception 'FEHLER: Trigger trg_content_wuensche_pruefen fehlt oder ist aus';
  end if;

  -- Rechte: anon nichts, authenticated nur lesen, eintragen, ändern
  foreach t in array array['public.content_wuensche', 'public.content_posts'] loop
    if not (select relrowsecurity from pg_class where oid = t::regclass) then
      raise exception 'FEHLER: RLS auf % ist aus', t;
    end if;
    foreach r in array array['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER'] loop
      if has_table_privilege('anon', t, r) then
        raise exception 'FEHLER: anon hat das Recht % auf %', r, t;
      end if;
      if r in ('SELECT', 'INSERT', 'UPDATE') and not has_table_privilege('authenticated', t, r) then
        raise exception 'FEHLER: authenticated fehlt das Recht % auf %', r, t;
      end if;
      if r not in ('SELECT', 'INSERT', 'UPDATE') and has_table_privilege('authenticated', t, r) then
        raise exception 'FEHLER: authenticated hat das Recht % auf %', r, t;
      end if;
    end loop;
  end loop;

  -- Regeln: je Befehl eine, kein „for all“, kein Löschen, keine feste Adresse mehr. Eine fremde Regel auf diesen
  -- Tabellen würde die neuen Grenzen aufweichen (Regeln gelten mit ODER), deshalb bricht die Migration dann ab.
  select string_agg(tablename || '.' || policyname, ', ') into t from pg_policies
   where schemaname = 'public' and tablename in ('content_wuensche', 'content_posts')
     and policyname not in ('content_wuensche_lesen', 'content_wuensche_anlegen', 'content_wuensche_aendern',
                            'content_posts_lesen', 'content_posts_anlegen', 'content_posts_aendern');
  if t is not null then
    raise exception 'FEHLER: Fremde Zugriffsregel auf den Content-Tabellen: %. Erst prüfen und entfernen, dann 0018 erneut ausführen.', t;
  end if;
  if (select count(*) from pg_policies where schemaname = 'public' and tablename in ('content_wuensche', 'content_posts')
       and cmd in ('SELECT', 'INSERT', 'UPDATE')) <> 6 then
    raise exception 'FEHLER: Auf content_wuensche und content_posts fehlt eine der Regeln für lesen, anlegen oder ändern';
  end if;
  if (select count(*) from pg_policies where schemaname = 'storage' and tablename = 'objects' and policyname like 'content_medien_%') <> 4 then
    raise exception 'FEHLER: Zugriffsregeln für den Bucket content-medien fehlen';
  end if;
  if exists (select 1 from pg_policies
              where ((schemaname = 'public' and tablename in ('content_wuensche', 'content_posts'))
                  or (schemaname = 'storage' and tablename = 'objects' and policyname like 'content_medien_%'))
                and coalesce(qual, '') || coalesce(with_check, '') like '%a technical member account%') then
    raise exception 'FEHLER: Eine Regel der Content-Seite fragt noch die feste Adresse des technischen Kontos ab';
  end if;

  -- content_stand: 18, weil oben alles bestanden ist, und nur für angemeldete Konten
  if public.content_stand() is distinct from 18 then
    raise exception 'FEHLER: content_stand() liefert % statt 18, obwohl die Prüfungen davor bestanden sind. Die Funktion und diese Selbstprüfung passen nicht zusammen.', public.content_stand();
  end if;
  if has_function_privilege('anon', 'public.content_stand()', 'EXECUTE')
     or not has_function_privilege('authenticated', 'public.content_stand()', 'EXECUTE') then
    raise exception 'FEHLER: Rechte auf content_stand() stimmen nicht';
  end if;
  -- Die Obergrenze braucht diese Sperrfunktion. Fehlt das Recht, scheiterte sonst jeder Wunsch des technischen Kontos.
  if not has_function_privilege('authenticated', 'pg_catalog.pg_advisory_xact_lock(bigint)', 'EXECUTE') then
    raise exception 'FEHLER: authenticated darf pg_advisory_xact_lock nicht aufrufen';
  end if;
  -- Ohne aktives technisches Konto in mitglieder wäre das Abgleich-Skript ab jetzt ausgesperrt
  if not exists (select 1 from public.mitglieder where rolle = 'technisch' and aktiv) then
    raise exception 'FEHLER: In mitglieder steht kein aktives Konto mit Rolle technisch. Erst a technical member account eintragen oder aktiv setzen (siehe 0011), sonst kann der Mac nichts mehr schreiben.';
  end if;
end
$pruefung$;

-- Schnittstelle neu einlesen lassen, damit rpc/content_stand sofort erreichbar ist
notify pgrst, 'reload schema';

commit;
