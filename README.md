# pocketware

Wardrobe manager: carousel of your clothes, worn tracking, laundry gauge, and tier list for donating/buying.

Installable web app (add to Home Screen on iPhone). Everything is stored on the device in IndexedDB; there is no account or backend.

Specs live in `specs/`.

## Develop

```sh
npm install
npm run dev     # local dev server
npm test        # logic + storage tests
npm run build   # production build in dist/
```

## Deploy

Static site: build command `npm run build`, output directory `dist`. `vercel.json` sets cache headers for the service worker and hashed assets.

## Backend: Cloudflare Workers (Free plan)

One Worker serves the app (static assets) and a small API at the same address. Only Free-plan, cardless products are
used, so compute and storage can't be billed: over a limit, a call fails instead.

| Piece | Free allowance | Our guard (fails gracefully before the hard limit) |
|---|---|---|
| Workers | 100k requests/day, 10 ms CPU/request | the app's own static files don't count |
| D1 (`DB`) | 5 GB, ledger only | n/a |
| KV (`PHOTOS`) backups | 1 GB, 1,000 writes/day | 900 MB, 900 writes and 900 deletes/day |
| Gemini (Google, billed to credits) | n/a | hard monthly cap `LIMIT_AI_USD_MONTH` (default $10, max $11) |

R2 is deliberately not used: it needs a card on file and bills past its free tier.

API (header `X-Api-Key`): `POST /v1/items/analyze?categories=...` (photo body), `PUT|GET|DELETE /v1/backup/(full|thumb)/<sha256>.jpg`,
`GET /v1/status`; `GET /admin/usage` (header `X-Admin-Token`).

**Local:** put `API_KEY`, `ADMIN_TOKEN`, `GEMINI_API_KEY` in `.dev.vars` (git-ignored), then
`npx wrangler d1 execute pocketware --local --file worker/schema.sql`, `npm run build`, `npx wrangler dev`.

**Deploy (once):**
```
npx wrangler login
npx wrangler d1 create pocketware              # put the id in wrangler.jsonc
npx wrangler kv namespace create PHOTOS        # put the id in wrangler.jsonc
npx wrangler d1 execute pocketware --remote --file worker/schema.sql
npx wrangler secret put API_KEY                # and ADMIN_TOKEN, GEMINI_API_KEY, optional ALERT_WEBHOOK_URL
npm run build && npx wrangler deploy
```
Keep the Cloudflare account on the Workers **Free** plan with no paid subscriptions.
