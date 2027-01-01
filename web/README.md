# SafeCordon Live Link Viewer (`web/`)

Lightweight public web viewer for expiring SafeCordon live location links.

## Why separate from Supabase?
Supabase rewrites `text/html` responses on `*.supabase.co` to `text/plain`, so the HTML map viewer is deployed on Vercel while the JSON API runs in `supabase/functions/live-link`.

## Deploy to Vercel
1. Push this repo to GitHub.
2. In your Vercel account: **Add New Project** -> import this repo.
3. Set **Root Directory** to `web`.
4. Add environment variables:
   - `PUBLIC_SUPABASE_URL` = your Supabase project URL (e.g. `https://<project-ref>.supabase.co`)
   - `PUBLIC_MAP_STYLE_URL` = optional MapLibre style URL (defaults to `https://tiles.openfreemap.org/styles/liberty`)
   - `PUBLIC_SUPABASE_ANON_KEY` = optional Supabase publishable key
5. Deploy and copy the live URL (e.g. `https://safecordon-live.vercel.app`).
6. Set `EXPO_PUBLIC_LIVE_LINK_BASE_URL` in `mobile/.env` to that URL.
7. Optional hardening: set `LIVE_LINK_ALLOWED_ORIGINS` on the `live-link` Supabase Edge Function to your exact Vercel domain.

## Security & Privacy
- Secret link token is read from the URL `#fragment` and sent via the `x-live-link-token` header (never placed in query strings or server logs).
- Anonymous browser viewer ID is stored locally and sent via `x-viewer-id` (hashed with SHA-256 on the server).
- Sends `X-Robots-Tag: noindex, nofollow, noarchive`, `Referrer-Policy: no-referrer`, and `Cache-Control: no-store`.
- Clears map data and stops polling immediately when a link ends, expires, or is revoked.
