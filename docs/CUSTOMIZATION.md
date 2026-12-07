# Customization and branding

Core7 Meet reads all branding and feature flags from Worker environment variables at runtime, so you can rebrand an instance without editing source code.

## Brand variables

The variable names and semantics align with `core7web`'s site look configuration (`name`, `logo`, `ink`, `accent`, `heading`), plus optional parent-site navigation:

| Variable            | Default      | Description                                                                                                                   |
| ------------------- | ------------ | ----------------------------------------------------------------------------------------------------------------------------- |
| `BRAND_NAME`        | `Core7 Meet` | App title, `<title>`, `og:site_name`, TOTP issuer, and `.ics` calendar `PRODID` (up to 80 chars).                             |
| `BRAND_LOGO_URL`    | `null`       | Root-relative (`/logo.png`) or `https://` logo URL shown in the header, favicons, and RealtimeKit presets (via `pnpm setup`). |
| `BRAND_ACCENT`      | `#3b82f6`    | 6-digit hex color (`#rrggbb` or `rrggbb`). Derives the full 300–700 accent, focus and RealtimeKit palette automatically.      |
| `BRAND_INK`         | `#09090b`    | 6-digit hex color for primary text and main buttons in light mode. Dark mode keeps high-contrast light text automatically.    |
| `BRAND_HEADING`     | `sans`       | Heading typeface style: `sans` (Geist) or `serif`.                                                                            |
| `BRAND_PARENT_NAME` | `null`       | Label for the back link in headers when `BRAND_PARENT_URL` is set (defaults to the URL's hostname).                           |
| `BRAND_PARENT_URL`  | `null`       | Optional `http://` or `https://` link back to your main website.                                                              |

Invalid hex colors or unsafe URLs (such as `javascript:` or protocol-relative `//`) are ignored and fall back to safe defaults.

### First-paint injection

When the Worker serves an HTML page, `worker/preview.ts` rewrites `<title>`, `application-name`, optional icon `<link>` tags, and embeds `window.__MEET_CONFIG__` in `<head>` with `Cache-Control: no-cache` so branding applies immediately with no flash. Non-HTML static files are returned untouched.

## Per-room customization

Every room can be customized independently from the in-room **Settings** drawer on `/<name>` or under **Room settings** on `/`:

- **Title, subtitle, and link name:** Set a short room subtitle displayed under the room title, or rename `/<name>`.
- **Theme:** Pick **Plain** (grid), **Point Cloud** (`constellation` — live cursor-reactive 3D point cloud on the room board and call setup screen), **Blueprint** (`blueprint`), **Topography** (`topography`), **Aurora** (`aurora`), **Warm Studio** (`studio`), or upload a private custom background (`custom`).
- **Room accent:** Override the deployment's `BRAND_ACCENT` per room (curated swatches or any hex color), updating focus rings, selections, links, the logo's core, point-cloud highlights, and RealtimeKit's UI palette when viewing or joining that room.
- **Purpose presets & sections:** Apply one-click templates (**Team room**, **Client call**, **Workshop**, **Quick call**) or toggle individual sections (**Agenda**, **Schedule**, **Polls**, **Resources**, **Recordings**) per room.
- **Call join defaults:** Configure whether participants join with their microphone muted (`muteOnJoin`) or camera off (`cameraOffOnJoin`) by default.

## Custom room backgrounds

You can keep instance-specific or private room backgrounds completely out of source control:

1. Open a room's **Settings** drawer (or **Your meetings** → **Room settings**).
2. Click **Upload image** and choose an `.svg`, `.png`, `.jpg`, or `.webp` file up to 5 MB.
3. The background is stored in the room's `FILES` R2 bucket (`rooms/<meeting id>/background`) and served via `/api/meetings/:id/background` **only to the owner and guests holding that room's team link**.

Security and privacy details:

- Backgrounds are served with `Content-Security-Policy: default-src 'none'; style-src 'unsafe-inline'; sandbox`, `X-Content-Type-Options: nosniff`, and `Vary: Cookie`.
- Public link previews (`/<name>`) for rooms with a custom background always use `/cards/default.png` so private room art is never exposed to link scrapers.

## The default Core7 look

Without `BRAND_*` overrides, the app uses the Core7 identity: a monochrome palette (neutral greys in light and dark, a graphite room board), Geist for interface text and headings, the Octa-7 mark with a lowercase Chakra Petch `core7` wordmark, and Core7 Meet's cobalt accent. Main buttons are ink on paper; the accent marks focus, selection, links and highlights. The palette lives as CSS variables in `src/styles.css`, and both fonts are self-hosted.

The default favicons and app icons (`public/favicon.*`, `public/core7-icon.*`, `public/apple-touch-icon.png`, `public/android-chrome-*.png`) come from `node scripts/render-icons.mjs`. Setting `BRAND_LOGO_URL` swaps the page's icon links for your logo at runtime; the install icons listed in `public/site.webmanifest` stay as built, so replace those files in your build if you need them changed.

## Built-in themes & link-preview cards

Built-in themes live in `worker/themes/` (`constellation`, `blueprint`, `topography`, `aurora`, `studio`), mapped in `worker/themes.ts` and `src/themes.ts`.

To regenerate link-preview cards (`public/cards/*.png`, 1200×630) for your brand name/logo or after editing `worker/themes/*.svg`:

```sh
BRAND_NAME="My Meet" BRAND_LOGO=./path/to/logo.png node scripts/render-cards.mjs
```

This writes `public/cards/default.png` (used by `/` landing links and private custom backgrounds) and one `.png` per built-in theme SVG (stripping `<title>` and `<text>` elements from SVGs).

## RealtimeKit call presets

`realtimekit/host.json` and `realtimekit/guest.json` define call permissions, video/screenshare quality, and RealtimeKit UI design tokens.

Run `pnpm setup` with `BRAND_ACCENT` and/or an `https://` `BRAND_LOGO_URL` to apply matching design tokens and logo directly to your RealtimeKit app presets:

```sh
CLOUDFLARE_ACCOUNT_ID=... CLOUDFLARE_API_TOKEN=... BRAND_ACCENT="#16a34a" BRAND_LOGO_URL="https://meet.example.com/logo.png" pnpm setup
```

To customize preset names (`RTK_HOST_PRESET`, `RTK_GUEST_PRESET`), recording filename prefix (`RECORDING_PREFIX`), or recording bucket (`RECORDINGS_BUCKET`), set those in `vars` and pass the same env vars to `pnpm setup`.
