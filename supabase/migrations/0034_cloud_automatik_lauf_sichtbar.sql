-- Content Factory, Migration 0034: Cloud-Lauf schon beim Start sichtbar
-- Einmalig im Supabase SQL-Editor des Projekts your Supabase project ausführen, nach 0028.
-- Danach 0034_selbsttest.sql (erwartet „ALLE PRUEFUNGEN BESTANDEN“).
--
-- Was sich ändert:
--  1. cloud_automatik_laeufe.status darf zusätzlich 'laeuft' sein.
--  2. Das technische Konto und die Gründer dürfen denselben Lauf am Ende aktualisieren.
--     Ohne Update bliebe ein bei 300 Sekunden abgebrochener Lauf unsichtbar oder ewig auf laeuft.
--
-- Idempotent. Ändert posting_beitraege, content_posts und den Publisher nicht.
-- Ohne 0034 schreibt der Cloud-Lauf weiter nur am Ende, wie nach 0028.

begin;

alter table public.cloud_automatik_laeufe drop constraint if exists cloud_automatik_laeufe_status_check;
alter table public.cloud_automatik_laeufe
  add constraint cloud_automatik_laeufe_status_check
  check (status in ('ok', 'warnung', 'fehler', 'laeuft'));

drop policy if exists cloud_automatik_laeufe_aendern on public.cloud_automatik_laeufe;
create policy cloud_automatik_laeufe_aendern on public.cloud_automatik_laeufe for update to authenticated
  using ((select public.ist_mitglied(array['technisch', 'gruender'])))
  with check ((select public.ist_mitglied(array['technisch', 'gruender'])));

grant select, insert, update on public.cloud_automatik_laeufe to authenticated;

commit;
