# pocketware

A wardrobe app for iPhone that keeps working offline. This repo holds the backup API and its cost kill switch.

## Zero-cost architecture

```
iPhone (home-screen web app)                     Oracle VM (shared with the check-in bot)
 ├─ IndexedDB (Dexie): items, photos, thumbs      └─ pocketware.service  (.NET 10, ≤128 MB, ≤20% CPU)
 ├─ resizes photos on the phone (JPEG)               ├─ SQLite: usage ledger + kill-switch state
 │                                                   └─ issues 5-minute upload/download links
 └──── photo bytes go straight to ───────────▶ Oracle Object Storage (Always Free: 20 GB)
App files: Cloudflare Pages (free, no card)
```

| Choice | Why it costs nothing |
|---|---|
| Phone does the heavy work (resizing, storage, UI) | The VM only answers small JSON requests |
| Photos upload directly to Object Storage via short-lived links | Photo bytes never pass through the VM's RAM, CPU or bandwidth |
| Files named by content hash, deduplicated in the ledger | Re-backing up the same photo costs zero requests |
| Usage counted locally in SQLite | Checking usage doesn't itself cost API calls; real bucket size is checked only every 6 h |
| systemd caps (`MemoryMax=128M`, `CPUQuota=20%`, `Nice=10`, idle I/O) | The bot always wins if they compete |
| No Google Cloud, no paid services | Google has no hard spending cap, only alerts that arrive hours late |

## The kill switch

Every billable Object Storage call goes through `KillSwitch.TryAuthorize`, and there are three layers:

1. **Per call (hard limit).** Before each call it checks whether this one would push actual usage past an authorised limit. If so, it refuses and trips the switch, so usage can't cross a limit between checks.
2. **Projection (every 15 min).** It projects month-end requests and egress from the faster of the month's average and the last 24 h, and storage 30 days ahead from its 7-day growth. A projection at **80%** sends a warning; one at **100%** trips the switch.
3. **Latched.** Once tripped it stays tripped:
   - A request or egress kill re-arms itself at the start of the next month, if the new projection is healthy.
   - A storage kill needs `POST /admin/reset` after you delete photos (deletes still work while killed).

While killed, uploads and restores return `503 backup-paused`. The app keeps working fully offline; only cloud backup pauses. Alerts go to the Discord webhook in `ALERT_WEBHOOK_URL`.

Authorised limits (`.env`) default to 75–80% of Always Free, and the app refuses to start if any limit is set above the free allowance:

| Meter | Authorised | Always Free |
|---|---|---|
| Storage | 15 GB | 20 GB |
| Object Storage requests | 40,000 / month | 50,000 / month |
| Egress | 100 GB / month | 10 TB / month |
| Max photo size | 3 MB | — |

Admin: `GET /admin/usage`, `POST /admin/kill?reason=...`, `POST /admin/reset` (header `X-Admin-Token`).

### Oracle-side backstops (set these up once in the console)
- **Keep the account on Free Tier (don't upgrade to Pay As You Go).** A Free Tier account can't be charged at all: anything beyond Always Free simply stops. This is the strongest kill switch, and it's outside the code. Check under *Billing → Upgrade and Manage Payment*.
- **Budget alert**: *Billing → Budgets*, budget of $1 with alerts on *forecast* > $0.01. Free, and it emails you if anything ever starts costing money.

## Item pipeline (Gemini)

Every photo goes through the same steps, so the whole wardrobe looks consistent:

1. **Phone** resizes the photo (1280 px JPEG) and posts it to `POST /v1/items/analyze?categories=...`.
2. **Classify** (`gemini-3.1-flash-lite`, about $0.001): category from the app's list, a short name, 1 to 3 colours, pattern.
3. **Enhance** (`gemini-3.1-flash-lite-image`, Nano Banana 2 Lite, about $0.035): a clean product shot of that one item,
   posed the same way for its category (ghost mannequin for tops and pants, pairs for shoes and socks...),
   on a flat key colour picked to be far from the item's colours.
4. **Phone** keys the background out into a transparent PNG and shows it with its category's animation
   (shirts sway, pants swing, socks hop, shoes turn, caps tilt, sunglasses glint).

If anything fails (offline, budget used up, Gemini error) the photo is saved as it is and can be enhanced later.

**Cost guard.** `AiBudget` reserves a worst-case estimate before each Gemini call and settles to the real cost from
`usageMetadata`, refusing any call that would pass `LIMIT_AI_USD_MONTH` (default $10, startup refuses more than $11).
It is separate from the Oracle kill switch, so an AI cap never pauses backups. Alerts go to the same webhook at 80% and
at the cap. On the Google side: budgets "pocketware gemini" (INR 1,000/month gross) and "ANY real charge" (INR 100 net)
email alerts, and the Developer Program credits pay for usage.

**Paying with credits needs a prepaid balance.** The Gemini API answers 402 until the project has its minimum prepay
(about $5) in AI Studio → Billing; the API reports this as `503 ai-billing`.

## Setup
1. Create bucket `pocketware-backups` (Standard tier, private) in ap-mumbai-1.
2. Instance principal: create a dynamic group matching the VM's OCID, then a policy:
   `Allow dynamic-group pocketware-vm to manage objects in compartment <c> where target.bucket.name='pocketware-backups'`
   and `Allow dynamic-group pocketware-vm to read buckets in compartment <c>`.
3. On the VM: `sudo bash deploy/setup-vm.sh ubuntu`, fill `/opt/pocketware/.env` from `deploy/.env.example`, add `deploy/Caddyfile` to Caddy.
4. Publish: `dotnet publish src/Pocketware.Api -c Release -r linux-x64 --self-contained false`, copy to `/opt/pocketware/releases/<ts>`, point `current` at it, then `sudo systemctl restart pocketware`.

Local dev: `POCKETWARE_DEV=1` uses an in-memory fake bucket. Tests: `dotnet test`.
