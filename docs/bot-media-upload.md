# Bot media upload (`/api/bot-media-upload`)

Content bots can upload images and videos without a `service_role` key. The endpoint checks `BOT_MEDIA_UPLOAD_TOKEN` and writes with the technical account.

## Setup

1. Set `BOT_MEDIA_UPLOAD_TOKEN` (at least 32 characters) plus `POSTING_URL`, `POSTING_ANON_KEY`, `POSTING_EMAIL`, and `POSTING_PASSWORT`.
2. Run `supabase/schema.sql` on a fresh project.
3. Keep the token on the bot host only.

Allowed brands: `brand-a`, `brand-b`, `brand-c`. Paths start with `bot/<brand>/`.
