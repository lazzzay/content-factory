-- Example channels for a fresh install. Replace handles and URLs with your own.
-- Run after schema.sql. Channels start with Anschluss "aus".

insert into public.posting_kanaele
  (schluessel, marke, plattform, plattform_code, handle, url, quelle, veroeffentlichung, hinweis, automatisch, bestaetigt, aktiv, konto_art)
values
  ('brand-a|instagram|brand-a', 'brand-a', 'Instagram', 'instagram', 'brand-a', 'https://www.instagram.com/brand-a/', 'example', 'official_api', 'Replace with your main account.', true, true, true, 'main'),
  ('brand-a|tiktok|brand-a-clips', 'brand-a', 'TikTok', 'tiktok', 'brand-a-clips', 'https://www.tiktok.com/@brand-a-clips', 'example', 'official_api', 'Clipping account.', true, true, true, 'masse'),
  ('brand-b|instagram|brand-b', 'brand-b', 'Instagram', 'instagram', 'brand-b', 'https://www.instagram.com/brand-b/', 'example', 'official_api', 'Replace with your Brand B account.', true, true, true, 'main'),
  ('brand-b|snapchat|brand-b', 'brand-b', 'Snapchat', 'snapchat', 'brand-b', 'https://www.snapchat.com/add/brand-b', 'example', 'manual', 'Manual Snapchat export.', false, true, true, 'main'),
  ('brand-c|instagram|brand-c', 'brand-c', 'Instagram', 'instagram', 'brand-c', 'https://www.instagram.com/brand-c/', 'example', 'official_api', 'Replace with your Brand C account.', true, true, true, 'main'),
  ('brand-c|resend|brand-c-newsletter', 'brand-c', 'Resend-Newsletter', 'resend', 'brand-c-newsletter', 'https://brand-c.example', 'example', 'official_api', 'Newsletter credentials stay outside the repo.', true, true, true, 'sonst')
on conflict (schluessel) do nothing;
