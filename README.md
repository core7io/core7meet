<img src="public/core7-icon.svg" alt="" width="64" height="64">

# Core7 Meet

**Own your core.** Simple video meeting rooms with agendas, schedules, polls, files, recordings, and crisp device-rendered presentations — running on a single Cloudflare Worker and [Cloudflare RealtimeKit](https://developers.cloudflare.com/realtime/realtimekit/).

Built by [Idea7](https://idea7.cc) for [Core7](https://core7.io).

![Core7 Meet interactive point-cloud landing page](docs/screenshots/landing.png)

## What makes it different

- **A calm, interactive front door:** Guests paste a team link or room name at `/` over a monochrome 3D point cloud that lights up in the accent color around the cursor. Signed-in owners land straight in their meeting dashboard.
- **Zero-account guest links kept out of logs:** Every room has a standing link (`/<name>#<code>`). The secret fragment stays client-side so it never reaches server logs or link previews, while the page itself lets guests open the room, answer polls, download `.ics` calendar invites, view shared resources, and join directly.
- **Tailored per room:** Pick from five curated themes (including the live `Point Cloud`, `Blueprint`, `Topography`, `Aurora`, and `Warm Studio`), upload a private R2 room background, choose a room accent color, toggle sections (`Agenda`, `Schedule`, `Polls`, `Resources`, `Recordings`) or apply purpose presets (`Team room`, `Client call`, `Workshop`, `Quick call`), and configure join-muted / camera-off call defaults.
- **Crisp slide & video presenting on mobile links:** Instead of burning cellular bandwidth screen-sharing a PDF or video, the host picks any PDF, image, or video from the room's files and every participant's browser renders it locally in sync (via `pdf.js` and R2 range requests).
- **Single-Worker footprint & zero-fork customization:** One Cloudflare Worker serves the React app, manages rooms in SQLite-backed Durable Objects, stores files and optional recordings in R2, and issues RealtimeKit join tokens — with runtime `BRAND_*` variables, Bearer `API_TOKEN`, Ed25519 host handoff (`c7m1`), `/api/health`, and `/api/export`.
- **Core7 design out of the box:** A monochrome light and dark interface set in Geist, with the animated Octa-7 mark and Core7 Meet's cobalt accent (`#3b82f6`). Set your own name, logo, accent and heading style with `BRAND_*` variables; see [Customization](docs/CUSTOMIZATION.md).

| Room board & agenda                                                                         | Live per-room customization                                                                                  |
| ------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| ![Room board with Point Cloud theme, agenda, and schedule](docs/screenshots/room-board.png) | ![Room settings drawer with themes, accents, presets, and join defaults](docs/screenshots/room-settings.png) |

## What this is / What this isn't

- **What this is:** Lightweight, host-controlled meeting rooms for small teams, mentoring groups, classes, and client calls on Cloudflare.
- **What this isn't:** A multi-tenant SaaS, a self-hosted SFU media server (media runs on Cloudflare RealtimeKit), or a feature-heavy enterprise webinar platform with waiting rooms, breakout rooms, or live transcription.

## Cost & requirements

Requires a Cloudflare account with Workers, Durable Objects (SQLite), R2, and RealtimeKit enabled.

- **Calls:** Fits inside Cloudflare RealtimeKit's free tier (10,000 participant-minutes/month) for small groups.
- **Recordings (optional):** First 100 minutes/month free, then $0.01/minute (~$0.90 for a 90-minute call), stored in your own R2 bucket (first 10 GB/month free).
- **Files & room state:** Stored in R2 and SQLite-backed Durable Objects on your Cloudflare account.

## 5-minute quickstart

### Local development

Use Node.js 22+ and pnpm 12 (`mise.toml` pins both):

```sh
pnpm install --frozen-lockfile
cp .dev.vars.example .dev.vars
# Fill in CLOUDFLARE_ACCOUNT_ID, REALTIMEKIT_APP_ID, OWNER_EMAIL,
# REALTIMEKIT_API_TOKEN, SESSION_SECRET, and OWNER_BOOTSTRAP_SECRET
pnpm dev
```

Visit `http://localhost:5173/owner`, enter your `OWNER_EMAIL` and `OWNER_BOOTSTRAP_SECRET`, then set a password and authenticator code under **Sign-in**.

### Deploy to Cloudflare

```sh
# 1. Provision the RealtimeKit app, presets, and R2 buckets
CLOUDFLARE_ACCOUNT_ID=... CLOUDFLARE_API_TOKEN=... pnpm setup

# 2. Copy the deployment template and fill in your account, domain, and vars
cp wrangler.example.jsonc wrangler.local.jsonc

# 3. Upload required secrets via stdin (never command arguments)
pnpm wrangler secret put REALTIMEKIT_API_TOKEN -c wrangler.local.jsonc < realtimekit-token.txt
pnpm wrangler secret put SESSION_SECRET -c wrangler.local.jsonc < session-secret.txt
pnpm wrangler secret put OWNER_BOOTSTRAP_SECRET -c wrangler.local.jsonc < bootstrap-secret.txt

# 4. Check, build, and deploy
pnpm check && WRANGLER_CONFIG=wrangler.local.jsonc pnpm build && pnpm wrangler deploy
```

See [Self-hosting](docs/SELF_HOSTING.md) for the complete deployment guide, private config overlays (upgrading without a fork), Cloudflare Access fallback, and optional R2 recordings.

## Documentation

- [Self-hosting & operations](docs/SELF_HOSTING.md) — Cloudflare setup, `pnpm setup`, owner bootstrap, recordings, smoke tests, and zero-fork overlays
- [Customization & branding](docs/CUSTOMIZATION.md) — `BRAND_*` variables, colors, typography, custom room backgrounds, and link-preview cards
- [API & integration](docs/API.md) — HTTP endpoints, Bearer `API_TOKEN`, Ed25519 host handoff (`c7m1`), `/api/health`, and `/api/export`
- [Architecture](docs/ARCHITECTURE.md) — Durable Objects, R2 storage, `#fragment` access model, client-side presenting, and RealtimeKit presets

## Repository layout

| Path                     | What it holds                                                                                                                                                                                                                                                                                                                                                                                                                  |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `src/`                   | React 19 + Tailwind 4 client app: theme tokens (`styles.css`), animated Octa-7 mark (`Logo`), interactive landing page (`LandingPage`, `PointCloud`), owner dashboard (`HomePage`), room page (`RoomPage`, `room/`, `RoomSettings`), call wrapper (`MeetingPage`), synced presenting (`present/`), handoff/sign-in, and recording player                                                                                       |
| `worker/`                | Hono Worker: API (`index.ts`, `room-api.ts`, `owner-api.ts`), config & brand (`config.ts`), curated SVG themes (`themes.ts`, `themes/`), Durable Objects (`rooms.ts`, `directory.ts`, `owner.ts`), auth & handoff (`tokens.ts`, `totp.ts`, `access.ts`, `handoff.ts`), R2 storage (`files.ts`, `recordings.ts`, `objects.ts`), RealtimeKit client (`realtimekit.ts`), HTML metadata injection (`preview.ts`), and Vitest tests |
| `realtimekit/`           | Host and guest RealtimeKit preset templates (`host.json`, `guest.json`)                                                                                                                                                                                                                                                                                                                                                        |
| `scripts/`               | `setup.mjs` (idempotent Cloudflare provisioning), `render-icons.mjs` (Core7 favicons and app icons), `render-cards.mjs` (Open Graph preview PNG generator), `smoke-call.mjs` (two-browser headless WebRTC + presenting check)                                                                                                                                                                                                  |
| `wrangler.example.jsonc` | Production deployment configuration template                                                                                                                                                                                                                                                                                                                                                                                   |

## Verification

```sh
pnpm check   # Biome lint/format, wrangler types check, tsc -b, Vitest Worker suite
pnpm build   # Production Vite + Worker bundle
pnpm smoke <team-link> [owner-session-file]   # Live two-browser headless WebRTC check
```

See [CONTRIBUTING.md](CONTRIBUTING.md) to contribute and [SECURITY.md](SECURITY.md) to report a vulnerability.

Built by [Idea7](https://idea7.cc) for [Core7](https://core7.io). Own your core. Licensed under [Apache-2.0](LICENSE).
