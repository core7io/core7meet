# Architecture

Core7 Meet runs as a single Cloudflare Worker serving a React single-page app (`src/`) and a Hono API (`worker/`), backed by SQLite Durable Objects, R2 buckets, and Cloudflare RealtimeKit.

## Request flow

```text
browser ── /assets/*, /cards/*, icons  →  Static Assets (no Worker run, except /assets/* for 404/caching)
   │
   ├── pages, /owner/*, /api/*         →  Worker (worker/index.ts)
   │                                        ├── MEETING_ROOMS (Durable Object per room)
   │                                        ├── ROOM_DIRECTORY (Durable Object for short names)
   │                                        ├── OWNER_ACCOUNTS (Durable Object per owner email)
   │                                        ├── FILES, RECORDINGS (R2 buckets)
   │                                        └── Cloudflare RealtimeKit REST API
   │
   └── call media & signaling          ────▶ Cloudflare RealtimeKit ──(optional upload)──▶ RECORDINGS (R2)
```

- **Static assets & HTML injection:** Built JS/CSS assets under `/assets/*` pass through the Worker so missing hashes return an uncached `404` instead of the SPA fallback HTML. All HTML responses are rewritten via `HTMLRewriter` (`worker/preview.ts`) to embed `window.__MEET_CONFIG__`, brand `<title>` / `<meta>` tags, and default Open Graph cards (`/cards/default.png`) on `/`.
- **Link previews (`/<name>`):** Chat apps fetch room URLs without `#<code>`. The Worker injects only the room's title and its Open Graph card (`/cards/constellation.png`, `/cards/blueprint.png`, `/cards/topography.png`, `/cards/aurora.png`, `/cards/studio.png`, or `/cards/default.png`)—never private custom room art or room contents.
- **Interactive UI & per-room customization:** Signed-out visitors at `/` (and `/welcome`) see `LandingPage` over a pure-canvas cursor-reactive 3D `PointCloud`, while rooms configured with the `constellation` theme also render `PointCloud` on their hero board and call setup screen. Each `MeetingRoom` Durable Object stores per-room `settings` (`subtitle`, `accent`, `sections`, `muteOnJoin`, `cameraOffOnJoin`) alongside its agenda, schedule, polls, and resources.

## Access & security model

- **Owner accounts (`worker/owner.ts`, `worker/owner-api.ts`):**
  - Passwords are hashed with PBKDF2-SHA256 (100,000 iterations) and a per-account salt.
  - Untrusted browsers require a single-use 6-digit TOTP code (RFC 6238); 10 failed tries lock password sign-in for 15 minutes.
  - Session tokens (`__owner`, `__trusted`, `__guest`, `__recording`) are HMAC-SHA256 JSON tokens signed with purpose-separated keys derived from `SESSION_SECRET` (`worker/tokens.ts`).
  - **Sign out everywhere** or changing credentials increments the account's epoch and records `revokedAt`, invalidating all existing `__owner`, `__trusted`, Cloudflare Access, and handoff tokens.
- **Standing team links (`worker/rooms.ts`, `worker/directory.ts`):**
  - Each room has a short URL `/<name>#<code>` with a 10-character random code (valid 180 days, or until reset or `SESSION_SECRET` rotation).
  - Because `#<code>` sits in the URL fragment, browsers never send it in HTTP requests, keeping codes out of server logs and CDN traces.
  - Resetting the link replaces the stored code and sweeps all `guest-*` participants out of RealtimeKit immediately (also backing out concurrent joins that raced the reset).
- **CSRF & uploads:**
  - Cookie-authenticated writes require a matching `Origin` header (`SameSite=Lax`).
  - Uploads stream into R2 through `FixedLengthStream(size)` (`worker/files.ts`) so mismatched bodies fail cleanly without exceeding limits (`50 MB` for room files, `5 MB` for custom backgrounds).
  - Active content types (`.html`, `.svg`) in room resources always download as attachments; custom backgrounds are served with `Content-Security-Policy: default-src 'none'; style-src 'unsafe-inline'; sandbox`.

## Room lifecycle

Archiving a room removes its guests from RealtimeKit, marks the RealtimeKit meeting `INACTIVE`, stops the team link immediately, and schedules a Durable Object alarm for 30 days later (`KEEP_ARCHIVED_MS`). Each `archive`, `restore`, and `purge` claims a storage lifecycle lock and reconciles against RealtimeKit's authoritative meeting status if an operation stalled (`STALE_MS`).

## Presenting in a call (`src/present/`)

Instead of screen-sharing static slides or pre-recorded video over a low-bitrate video stream, the host picks any PDF, image, or video from the room's resources:

- The room's Durable Object holds the authoritative presentation state (`open`, `file`, `page`, `playing`, `time`, `at`, `version`) scoped to the active RealtimeKit call session (`call`), so a new call always starts clean.
- RealtimeKit carries only a lightweight `"changed"` signal (with a 20-second fallback poll); devices fetch the state from `GET /api/meetings/:id/presentation` and render locally inside a shadow-DOM client plugin (`src/present/plugin.ts`).
- `pdfjs-dist` is loaded on demand only when a PDF is displayed, and Wi-Fi/wired desktop devices preload room slides up to 40 MB (while cellular or Save-Data clients fetch only what is shown).
- Note: RealtimeKit's cloud recorder captures camera and screen-share tracks only, not the client-side presentation overlay.

## In-call hints (`src/call/`)

Small helpers laid over RealtimeKit's meeting screen, each shown only when it applies:

- **"You're muted":** talking with the microphone off shows a hint with an Unmute button for six seconds, then not again for 30 seconds. RealtimeKit mutes by silencing the microphone track rather than closing it, so the page listens to a copy of that track on the device itself; no sound is sent or kept. A call joined muted opens no microphone, so the hint starts after the first unmute.
- **Empty-room card:** while nobody else is in the call it says so; the owner's card has a Copy team link button. It goes when someone joins and can be closed.
- **Keyboard shortcuts:** ⌘D / Ctrl+D turns the microphone on or off and ⌘E / Ctrl+E the camera, as in Google Meet; RealtimeKit's button tooltips name them. They do nothing while typing in a field.

## Presets & call quality

Defaults in `realtimekit/host.json` and `realtimekit/guest.json`:

- **Host:** 720p simulcast camera on a computer (up to 9 tiles on desktop, 4 on mobile), host moderation controls, public text/file chat. On a phone the owner sends the guest camera below, since encoding 720p in three copies makes phones run hot.
- **Guest:** 480p at 15 fps (`LIGHT_CAMERA` in `src/MeetingPage.tsx`) with `h` (full) and `q` (half) simulcast encodings so mobile thumbnail grids receive half-resolution streams.
- **Screen shares:** Capped at 1080p, 15 fps, `contentHint = 'detail'`, and `max_screenshare_count: 1` so text remains readable even on cellular connections. The call's own tab is left out of the browser's share picker (`selfBrowserSurface: 'exclude'`).
