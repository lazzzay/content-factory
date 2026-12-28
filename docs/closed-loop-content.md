# Closed-loop content

Bots upload media through `POST /api/bot-media-upload` and read returned drafts through `GET /api/bot-revisionen`. Approval stays on `/review`. A left swipe sets `pipeline = entwurf` and stores `aenderung_notiz`.

## Manifest

```json
{
  "version": 1,
  "marke": "brand-a",
  "bucket": "social-media",
  "apiUrl": "https://content-factory.example",
  "beitraege": [
    {
      "key": "brand-a-reel-2026-12-28",
      "kanalSchluessel": "brand-a|instagram|brand-a",
      "plattform_code": "instagram",
      "format": "Reel",
      "sprache": "de",
      "titel": "Hook",
      "text": "Caption",
      "geplant_fuer": "2026-12-28T18:00:00+01:00",
      "dateien": [{ "pfad": "reel.mp4", "mimeType": "video/mp4" }]
    }
  ]
}
```

Allowed `marke` values: `brand-a`, `brand-b`, `brand-c`.

## CLI

```bash
node scripts/bot-upload-batch.mjs --manifest ./cms-upload-manifest.json --dry-run
```
