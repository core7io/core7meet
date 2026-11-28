# Self-hosting Core7 Meet

Core7 Meet deploys as a single Cloudflare Worker with three SQLite-backed Durable Objects (`MeetingRoom`, `RoomDirectory`, `OwnerAccount`), two R2 buckets (`FILES` and `RECORDINGS`), and a Cloudflare RealtimeKit app.

## Prerequisites

1. Node.js 22+ and `pnpm` (`mise install` installs the pinned versions from `mise.toml`).
2. A Cloudflare account with Workers Paid (required for SQLite Durable Objects and R2), R2 enabled, and Cloudflare RealtimeKit enabled.
3. A Cloudflare API token (`REALTIMEKIT_API_TOKEN`) with **Account → Realtime → Admin** (and optionally **Account → Workers R2 Storage → Edit** if you want `pnpm setup` to create the R2 buckets automatically).

## 1. Provision Cloudflare resources

Run the idempotent setup script:

```sh
CLOUDFLARE_ACCOUNT_ID=<account-id> CLOUDFLARE_API_TOKEN=<token> pnpm setup
```

`pnpm setup` finds or creates:

- the RealtimeKit app (`RTK_APP_NAME`, default `core7meet`)
- the host and guest presets (`RTK_HOST_PRESET`, default `meet_host`; `RTK_GUEST_PRESET`, default `meet_guest`) from `realtimekit/host.json` and `realtimekit/guest.json`
- the R2 buckets (`RECORDINGS_BUCKET`, default `meet-recordings`; `FILES_BUCKET`, default `meet-files`)

If your token does not include R2 permissions, `pnpm setup` prints the exact `wrangler r2 bucket create` commands to run manually.

Preview what `pnpm setup` would change without making any writes:

```sh
CLOUDFLARE_ACCOUNT_ID=<account-id> CLOUDFLARE_API_TOKEN=<token> pnpm setup --dry-run
```

## 2. Configure Wrangler

Copy the template configuration to a gitignored file (`wrangler.local.jsonc`) or keep it in a private config overlay (recommended below):

```sh
cp wrangler.example.jsonc wrangler.local.jsonc
```

Fill in:

- `account_id` and `routes` (or set `"workers_dev": true` if you don't use a custom domain)
- `vars.CLOUDFLARE_ACCOUNT_ID`
- `vars.REALTIMEKIT_APP_ID` (printed by `pnpm setup`)
- `vars.OWNER_EMAIL` (one email, or comma-separated owner emails)

## 3. Set secrets

Always upload secrets via stdin rather than command-line arguments so secrets stay out of shell history and process lists:

```sh
# Required
pnpm wrangler secret put REALTIMEKIT_API_TOKEN -c wrangler.local.jsonc < realtimekit-token.txt
pnpm wrangler secret put SESSION_SECRET -c wrangler.local.jsonc < session-secret.txt

# Recommended for first-run owner sign-in without Cloudflare Access (at least 24 characters)
pnpm wrangler secret put OWNER_BOOTSTRAP_SECRET -c wrangler.local.jsonc < bootstrap-secret.txt
```

Generate a strong `SESSION_SECRET` (at least 32 characters) or `OWNER_BOOTSTRAP_SECRET` (at least 24 characters) with:

```sh
openssl rand -base64 36 > session-secret.txt
```

## 4. Deploy and set your owner password

```sh
pnpm check && WRANGLER_CONFIG=wrangler.local.jsonc pnpm build && pnpm wrangler deploy
```

Verify readiness at `/api/health` (`200 { "status": "ok", ... }`). If required configuration is missing, `/api/health` returns `503` listing the missing variable names.

To complete initial owner setup:

1. Open `/owner` in your browser.
2. Enter your `OWNER_EMAIL` and `OWNER_BOOTSTRAP_SECRET`.
3. Under **Sign-in**, choose a password (12+ characters) and add the authenticator (TOTP) key to your password manager or authenticator app, then enter the 6-digit code to save.

Once a password is saved, `/api/owner/bootstrap` automatically disables itself (`409 already_set_up`), and you can remove `OWNER_BOOTSTRAP_SECRET` with `wrangler secret delete`.

## Optional: Meeting recordings

Meetings and file uploads work without R2 recording credentials. To enable in-call recording:

1. Create an R2 API token (**Account → R2 → Manage R2 API Tokens**) with **Object Write** permission scoped to your recordings bucket (`meet-recordings`).
2. Upload the S3 credentials as Worker secrets:

```sh
pnpm wrangler secret put R2_ACCESS_KEY_ID -c wrangler.local.jsonc < r2-access-key-id.txt
pnpm wrangler secret put R2_SECRET_ACCESS_KEY -c wrangler.local.jsonc < r2-secret-access-key.txt
```

RealtimeKit uploads H.264 1080p MP4 recordings directly to your R2 bucket (and RealtimeKit's own 7-day bucket is turned off). Files stay until you delete them or a removed meeting is purged after 30 days.

## Optional: Cloudflare Access email fallback

To allow signing in with a one-time emailed code when you lose your password:

1. Create a Cloudflare Access self-hosted application protecting only `<your-domain>/owner/login` with an **Allow** policy for your `OWNER_EMAIL` (using One-time PIN).
2. Add `ACCESS_TEAM_DOMAIN` (for example `your-team.cloudflareaccess.com`) and `ACCESS_AUD` (the application's Audience tag) to `vars` in your deployment config.

## Local development

```sh
cp .dev.vars.example .dev.vars
# Fill in CLOUDFLARE_ACCOUNT_ID, REALTIMEKIT_APP_ID, OWNER_EMAIL,
# REALTIMEKIT_API_TOKEN, SESSION_SECRET, and OWNER_BOOTSTRAP_SECRET
pnpm dev
```

Visit `http://localhost:5173/owner` and sign in with `OWNER_EMAIL` + `OWNER_BOOTSTRAP_SECRET`.

## Two-browser call check

After deploying or while running `pnpm dev`, run a real headless two-browser call (audio, video, screen share, and optionally in-call PDF presenting):

```sh
pnpm smoke <team-link> [owner-session-file]
```

Pass a file containing your `__owner` cookie value as the second argument to also test adding and presenting a one-page PDF mid-call. `pnpm smoke` proves the path through the app and RealtimeKit in headless Chromium; it does not replace testing on real phones or restricted networks.

## Upgrading without a fork (private config overlay)

Keep your production configuration in a separate private repository instead of forking `core7meet`:

1. Store your private `wrangler.jsonc` and optional custom icon/assets in your ops repo.
2. In your deploy script or CI job, check out a tagged release of `core7meet`, copy your `wrangler.jsonc` and public assets over it, run `pnpm install --frozen-lockfile && pnpm build`, and run `pnpm wrangler deploy`.

> **Important when migrating an existing Worker:** If you already deployed an earlier version of this Worker with prior Durable Object migration tags (for example `v1` through `v6`), **keep all prior `migrations` entries** in your private `wrangler.jsonc` so Cloudflare preserves your existing `MeetingRoom`, `RoomDirectory`, and `OwnerAccount` Durable Object namespaces. Only fresh deployments should start at `v1`.
