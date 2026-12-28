-- Content Factory, Migration 0032: Bot-Upload nach posting-medien und social-media
-- Einmalig im Supabase SQL-Editor des Projekts your Supabase project ausführen, nach 0031.
-- Danach 0032_selbsttest.sql (erwartet „ALLE PRUEFUNGEN BESTANDEN“).
--
-- Was sich ändert:
--  1. Das technische Konto darf unter bot/<marke>/ in posting-medien und social-media anlegen
--     und abgelehnte Bot-Dateien dort wieder löschen. Gründer behalten ihren eigenen Ordner
--     in posting-medien. Kein service_role.
--  2. Beide Buckets nehmen JPEG, PNG, WebP, GIF, MP4, MOV und WebM, höchstens 150 MB.
--     posting-medien bleibt privat, social-media bleibt öffentlich. social-media wird
--     angelegt, falls der Bucket auf einer frischen Datenbank noch fehlt.
--  3. Funktion bot_media_stand() liefert 32, solange die Regeln stehen.
--
-- Idempotent. Ändert content_posts und posting_beitraege nicht.

begin;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values
  ('posting-medien', 'posting-medien', false, 157286400, array[
    'image/jpeg', 'image/png', 'image/webp', 'image/gif',
    'video/mp4', 'video/quicktime', 'video/webm'
  ]),
  ('social-media', 'social-media', true, 157286400, array[
    'image/jpeg', 'image/png', 'image/webp', 'image/gif',
    'video/mp4', 'video/quicktime', 'video/webm'
  ])
on conflict (id) do update set
  public = excluded.public,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "posting_medien_bot_anlegen" on storage.objects;
create policy "posting_medien_bot_anlegen" on storage.objects for insert to authenticated
  with check (
    bucket_id = 'posting-medien'
    and (select public.ist_mitglied(array['technisch']))
    and (storage.foldername(name))[1] = 'bot'
    and (storage.foldername(name))[2] in ('brand-b', 'brand-c', 'brand-a')
  );

drop policy if exists "social_media_bot_anlegen" on storage.objects;
create policy "social_media_bot_anlegen" on storage.objects for insert to authenticated
  with check (
    bucket_id = 'social-media'
    and (select public.ist_mitglied(array['technisch']))
    and (storage.foldername(name))[1] = 'bot'
    and (storage.foldername(name))[2] in ('brand-b', 'brand-c', 'brand-a')
  );

drop policy if exists "posting_medien_bot_loeschen" on storage.objects;
create policy "posting_medien_bot_loeschen" on storage.objects for delete to authenticated
  using (
    bucket_id = 'posting-medien'
    and (select public.ist_mitglied(array['technisch']))
    and (storage.foldername(name))[1] = 'bot'
    and (storage.foldername(name))[2] in ('brand-b', 'brand-c', 'brand-a')
  );

drop policy if exists "social_media_bot_loeschen" on storage.objects;
create policy "social_media_bot_loeschen" on storage.objects for delete to authenticated
  using (
    bucket_id = 'social-media'
    and (select public.ist_mitglied(array['technisch']))
    and (storage.foldername(name))[1] = 'bot'
    and (storage.foldername(name))[2] in ('brand-b', 'brand-c', 'brand-a')
  );

drop policy if exists "social_media_bot_lesen" on storage.objects;
create policy "social_media_bot_lesen" on storage.objects for select to authenticated
  using (
    bucket_id = 'social-media'
    and (select public.ist_mitglied(array['gruender', 'technisch']))
  );

create or replace function public.bot_media_stand() returns integer
language plpgsql stable security invoker set search_path = public as $fn$
begin
  if not exists (
    select 1 from storage.buckets
    where id = 'posting-medien' and not public and file_size_limit >= 157286400
  ) then
    return 23;
  end if;
  if not exists (
    select 1 from storage.buckets
    where id = 'social-media' and public and file_size_limit >= 157286400
  ) then
    return 23;
  end if;
  if not exists (
    select 1 from pg_policies
    where schemaname = 'storage' and tablename = 'objects'
      and policyname = 'posting_medien_bot_anlegen'
  ) then
    return 23;
  end if;
  if not exists (
    select 1 from pg_policies
    where schemaname = 'storage' and tablename = 'objects'
      and policyname = 'social_media_bot_anlegen'
  ) then
    return 23;
  end if;
  if not exists (
    select 1 from pg_policies
    where schemaname = 'storage' and tablename = 'objects'
      and policyname = 'posting_medien_bot_loeschen'
  ) then
    return 23;
  end if;
  if not exists (
    select 1 from pg_policies
    where schemaname = 'storage' and tablename = 'objects'
      and policyname = 'social_media_bot_loeschen'
  ) then
    return 23;
  end if;
  return 32;
end $fn$;

revoke all on function public.bot_media_stand() from public, anon;
grant execute on function public.bot_media_stand() to authenticated;

commit;
