# Cloud automation

Daily slot coverage and dispatch for active channels. Slot briefs are placeholders, not finished posts. Nothing is sent until a founder approves the post.

## Setup

1. Run `supabase/schema.sql`.
2. Deploy the Edge Function if you want it:

```bash
supabase functions deploy cloud-automatik --project-ref your-project-ref --no-verify-jwt
```

3. Set `CLOUD_AUTOMATIK_TOKEN`, `POSTING_EMAIL`, and `POSTING_PASSWORT`.
4. In Vercel, set the same values plus `CRON_SECRET`.
5. For 30-minute dispatch, set GitHub Actions secret `CLOUD_AUTOMATIK_TOKEN` and variable `CONTENT_FACTORY_URL`.

## Tests

```bash
node --test cloud-automatik-logik.test.mjs cms-logik.test.mjs publisher/logik.test.mjs
```
