# Content Factory

Content Factory is an open-source CMS for planning, reviewing, and publishing social content. It was created and is owned by **Louis Lazay** (`@lazzzay`). Community contributions are welcome: open an issue, suggest a feature, or send a pull request.

## Features

- **Swipe Review** (`/review`): dating-app-style morning queue. Swipe right to approve, swipe left to send a draft back with feedback.
- **Ideas Hub** (`/ideen`): central board for reel and post ideas, with brand, format, status, and priority filters.
- **Content calendar and queue** (`/content`): calendar, approval queue, revision list, Snapchat export, and channel overview.
- **Multi-platform auto-posting**: after a founder approval, the publisher and cloud dispatcher can send due posts to connected platforms. Nothing goes out without approval.
- **Raw material upload** (`/rohmaterial`): upload unsorted videos into private storage and track editing status.
- **Configurable brands**: default brands are `brand-a`, `brand-b`, and `brand-c`. Change `brands.json` and your channel rows to match your own accounts.

## Tech stack

- Static HTML, CSS, and vanilla JavaScript
- Vercel serverless functions for uploads, OAuth, bot media, and the cloud dispatcher
- Supabase Auth, Postgres, and Storage
- Optional Supabase Edge Function `cloud-automatik`
- Optional GitHub Actions dispatcher every 30 minutes

## Quick start

1. Clone the repository:

```bash
git clone https://github.com/lazzzay/content-factory.git
cd content-factory
```

2. Copy the environment template and fill in your own values:

```bash
cp .env.example .env
cp config.example.js config.js
```

Edit `config.js` with your Supabase URL and anon key. Never commit `.env` or `config.js`.

3. Create a Supabase project, then run `supabase/schema.sql` in the SQL editor. Optionally run `supabase/seed.example.sql` and replace the example handles.

4. Create Auth users, then add each person to `public.mitglieder` with role `gruender` or `technisch`.

5. Install and run locally:

```bash
npm install
npm test
npm run typecheck
npm run build
npm run dev
```

Open `http://localhost:4173`.

## Deploy

### Vercel

1. Import the repository into Vercel.
2. Set the environment variables from `.env.example`.
3. Set the build command to `npm run build` if you want `config.js` generated from env vars.
4. Deploy. The daily coverage cron is already defined in `vercel.json`.

### Optional cloud dispatcher

- Deploy `supabase/functions/cloud-automatik` to your Supabase project.
- Set `CLOUD_AUTOMATIK_TOKEN`, `POSTING_EMAIL`, and `POSTING_PASSWORT`.
- For 30-minute dispatch, set the GitHub Actions secret `CLOUD_AUTOMATIK_TOKEN` and `CONTENT_FACTORY_URL`.

There is no Cloudflare Worker in this repository. Scheduling uses Vercel Cron, GitHub Actions, and the optional Edge Function.

## Project layout

- `/review`, `/ideen`, `/content`, `/rohmaterial`: app pages
- `api/`: Vercel functions
- `publisher/`: platform adapters
- `cloud-automatik/`: coverage and dispatch runner
- `supabase/schema.sql`: Content Factory tables only

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). Please do not commit secrets, customer data, or private account inventories.

## License

MIT. See [LICENSE](LICENSE). Copyright (c) 2026 Louis Lazay.
