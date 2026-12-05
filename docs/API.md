# API and integration reference

Core7 Meet exposes a small JSON HTTP API under `/api/*` for browser clients, automation, and integrations such as `core7web`.

## Authentication modes

1. **Owner cookie (`__owner`):** Issued by password + TOTP sign-in (`POST /api/owner/sign-in`), first-run bootstrap (`POST /api/owner/bootstrap`), Ed25519 host handoff (`POST /api/owner/handoff`), or Cloudflare Access (`GET /owner/login`). All cookie-authenticated writes require a matching same-site `Origin` header.
2. **Guest cookie (`__guest`):** Scoped to a single meeting and standing link code via `POST /api/rooms/:name/open`.
3. **Bearer API token (`Authorization: Bearer <API_TOKEN>`):** Optional server-to-server owner authentication when the `API_TOKEN` secret (at least 24 characters) is configured.
   - Bypasses the browser `Origin` check for server-to-server requests.
   - Invalid or unconfigured `Bearer` headers always fail closed with `401` (never falling back to cookies).
   - Interactive credential/session endpoints (`POST /api/owner/authenticator`, `PUT /api/owner/credentials`, `POST /api/owner/sign-out`) reject Bearer API tokens with `403`.

## Public & health endpoints

| Method | Path                     | Auth            | Description                                                                                                                                              |
| ------ | ------------------------ | --------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET`  | `/api/health`            | None            | Returns `200 { status: 'ok', version, features }` when configured, or `503 { status: 'unconfigured', missing }` listing missing required variable names. |
| `GET`  | `/api/config`            | None            | Returns `{ brand, features }` used by the client UI.                                                                                                     |
| `GET`  | `/api/me`                | Cookie / Bearer | Returns `{ role: 'owner', email }` or `{ role: 'guest', meetingId, name }`, or `401` when signed out.                                                    |
| `POST` | `/api/rooms/:name/open`  | None / Cookie   | Redeems `{ code }` from a room link's `#code` fragment, sets `__guest`, and returns `{ meetingId }`.                                                     |
| `POST` | `/api/recordings/redeem` | None            | Redeems `{ token }` from `/recording#<token>`, sets a path-scoped `__recording` cookie, and returns `{ src, title }`.                                    |

## Owner sign-in & Ed25519 host handoff

| Method | Path                       | Auth         | Description                                                                                                                                                        |
| ------ | -------------------------- | ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `GET`  | `/api/owner/sign-in`       | None         | Returns `{ passwordSignIn, emailSignIn, bootstrap }`.                                                                                                              |
| `POST` | `/api/owner/sign-in`       | None         | Password (+ TOTP `code` on untrusted browsers) sign-in.                                                                                                            |
| `POST` | `/api/owner/bootstrap`     | None         | First-run sign-in with `{ email, secret }` matching `OWNER_BOOTSTRAP_SECRET` before any password exists (`404` if disabled, `409 already_set_up` once configured). |
| `POST` | `/api/owner/handoff`       | None         | Redeems a single-use Ed25519 `c7m1` handoff token (`404` if `HANDOFF_PUBLIC_KEY` is unset).                                                                        |
| `POST` | `/api/owner/authenticator` | Owner cookie | Generates a new TOTP secret and `otpauth://` URI.                                                                                                                  |
| `PUT`  | `/api/owner/credentials`   | Owner cookie | Saves password + TOTP secret after verifying a live TOTP code; signs out other sessions.                                                                           |
| `POST` | `/api/owner/sign-out`      | Owner cookie | Clears `__owner`; with `{ everywhere: true }`, increments session epoch and revokes prior Access/handoff assertions.                                               |

### Host handoff token format (`c7m1`)

When `HANDOFF_PUBLIC_KEY` (a 43-character unpadded base64url raw 32-byte Ed25519 public key) is configured, an external system such as `core7web` can sign the owner directly into `<meet-origin>/owner/handoff?return=<path>#<token>`.

Token wire format:

```text
c7m1.<base64url(claims-json)>.<base64url(ed25519-signature)>
```

The Ed25519 signature is computed over the ASCII bytes of `c7m1.<base64url(claims-json)>`.

Required JSON claims (no extra fields allowed):

| Claim   | Type    | Constraints                                                                  |
| ------- | ------- | ---------------------------------------------------------------------------- |
| `typ`   | string  | Must equal `"core7meet.handoff"`                                             |
| `v`     | integer | Must equal `1`                                                               |
| `aud`   | string  | Exact origin of the target Meet instance (e.g. `"https://meet.example.com"`) |
| `email` | string  | Must match a configured `OWNER_EMAIL` (case-insensitive)                     |
| `nonce` | string  | 22–64 characters matching `/^[A-Za-z0-9_-]{22,64}$/` (single-use)            |
| `iat`   | integer | Unix timestamp (seconds); allowed up to 5 seconds of clock skew              |
| `exp`   | integer | Unix timestamp (seconds); `exp > iat` and `exp - iat <= 60`                  |

Nonces are recorded atomically in the `OwnerAccount` Durable Object's SQLite `handoff_nonces` table; replays and tokens issued before the last **Sign out everywhere** are refused with `403 { "error": "invalid_handoff" }`.

## Rooms, meetings, and exports

| Method   | Path                           | Auth          | Description                                                                                                                                                           |
| -------- | ------------------------------ | ------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET`    | `/api/meetings`                | Owner         | List active rooms (`{ meetings }`).                                                                                                                                   |
| `POST`   | `/api/meetings`                | Owner         | Create a room (`{ title, theme?, settings? }`).                                                                                                                       |
| `GET`    | `/api/meetings/archived`       | Owner         | List archived rooms eligible for restore (`{ meetings }`).                                                                                                            |
| `GET`    | `/api/meetings/:id`            | Owner / Guest | Get room details, standing `link`, `theme`, `hasCustomBackground`, `backgroundRev`, `settings`, `description`, `meetings`, `polls`, and `resources`.                  |
| `PATCH`  | `/api/meetings/:id`            | Owner         | Update `title`, `name`, `theme` (`null`, `"constellation"`, `"blueprint"`, `"topography"`, `"aurora"`, `"studio"`, or `"custom"` if uploaded), or partial `settings`. |
| `DELETE` | `/api/meetings/:id`            | Owner         | Archive room for 30 days (`409 recording_unfinished` if a recording is still running/uploading).                                                                      |
| `POST`   | `/api/meetings/:id/restore`    | Owner         | Restore an archived room.                                                                                                                                             |
| `DELETE` | `/api/meetings/:id/archived`   | Owner         | Permanently purge an archived room, its files, and its recordings immediately.                                                                                        |
| `POST`   | `/api/meetings/:id/join`       | Owner / Guest | Issue a RealtimeKit join token (`{ authToken }`) using `RTK_HOST_PRESET` or `RTK_GUEST_PRESET`.                                                                       |
| `POST`   | `/api/meetings/:id/link`       | Owner         | Get or create the standing team link (`{ url, expiresAt }`).                                                                                                          |
| `POST`   | `/api/meetings/:id/link/reset` | Owner         | Rotate the team link and remove all existing guests from RealtimeKit.                                                                                                 |
| `GET`    | `/api/export`                  | Owner         | Export `{ schemaVersion: 1, exportedAt, rooms }` covering active and restorable archived rooms including `settings` (poll answers strip internal voter IDs).          |

### Room `settings` object

Per-room customization stored in `MeetingRoom` and accepted as full or partial patches on `POST /api/meetings` and `PATCH /api/meetings/:id`:

```json
{
	"subtitle": "Weekly architecture review",
	"accent": "#10b981",
	"sections": {
		"description": true,
		"schedule": true,
		"polls": false,
		"resources": true,
		"recordings": true
	},
	"muteOnJoin": false,
	"cameraOffOnJoin": false
}
```

- `subtitle`: optional single-line string up to 120 characters (`null` or empty clears).
- `accent`: optional 6-digit hex color `#rrggbb` (`null` or empty restores the instance `BRAND_ACCENT`).
- `sections`: partial boolean overrides controlling which room blocks render on `/<name>`.
- `muteOnJoin` / `cameraOffOnJoin`: booleans applied to RealtimeKit `initMeeting({ defaults })` when joining `/m/:id`.

## Room content, files, backgrounds, and recordings

| Method                     | Path                                         | Auth                                | Description                                                                                                     |
| -------------------------- | -------------------------------------------- | ----------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| `PUT`                      | `/api/meetings/:id/description`              | Owner                               | Save Markdown description (`{ text }`, max 20,000 chars).                                                       |
| `POST`                     | `/api/meetings/:id/schedule`                 | Owner                               | Add scheduled meeting (`{ title, start, minutes }`).                                                            |
| `PUT` / `DELETE`           | `/api/meetings/:id/schedule/:entry`          | Owner                               | Update or delete a scheduled meeting.                                                                           |
| `POST`                     | `/api/meetings/:id/polls`                    | Owner                               | Create a poll (`{ question, minutes, options }`).                                                               |
| `PUT` / `PATCH` / `DELETE` | `/api/meetings/:id/polls/:poll`              | Owner                               | Edit poll options, toggle `{ closed }`, or delete poll.                                                         |
| `PUT`                      | `/api/meetings/:id/polls/:poll/answer`       | Owner / Guest                       | Submit or update browser's vote (`{ name, choices }`).                                                          |
| `POST` / `PUT` / `DELETE`  | `/api/meetings/:id/resources` (`/:resource`) | Owner                               | Add, edit, or delete links/embeds/files.                                                                        |
| `POST`                     | `/api/meetings/:id/resources/:resource/move` | Owner                               | Reorder resource (`{ by: -1 \| 1 }`).                                                                           |
| `POST`                     | `/api/meetings/:id/files?name=...&title=...` | Owner                               | Stream file up to 50 MB into R2 (validated with `FixedLengthStream`).                                           |
| `GET`                      | `/api/meetings/:id/files/:resource`          | Owner / Guest                       | Serve room file with `Range` and `ETag` support.                                                                |
| `GET`                      | `/api/meetings/:id/background`               | Owner / Guest                       | Serve built-in or custom room background with CSP sandbox headers.                                              |
| `PUT` / `DELETE`           | `/api/meetings/:id/background`               | Owner                               | Upload (`image/svg+xml`, `image/png`, `image/jpeg`, `image/webp`, max 5 MB) or remove custom R2 background.     |
| `GET` / `PUT`              | `/api/meetings/:id/presentation`             | Owner+Guest (`GET`) / Owner (`PUT`) | Read or update in-call synchronized presentation state (`?call=<session>`).                                     |
| `GET` / `POST` / `DELETE`  | `/api/meetings/:id/recording`                | Owner                               | Check recording status (`{ recording, enabled }`), start, or stop recording (`503` if R2 recording keys unset). |
| `GET`                      | `/api/meetings/:id/recordings`               | Owner / Guest                       | List recordings (guests see only `shared: true`).                                                               |
| `GET`                      | `/api/recordings/:meetingId/:file`           | Owner / Shared Guest / Link         | Stream recording MP4 with byte-range seeking (`206`).                                                           |
| `PATCH` / `DELETE`         | `/api/recordings/:meetingId/:file`           | Owner                               | Toggle `{ shared }` for room guests or delete recording.                                                        |
| `POST`                     | `/api/recordings/:meetingId/:file/link`      | Owner                               | Mint a 30-day share link (`/recording#<token>`).                                                                |

## Error codes

API errors return JSON `{ "error": "<code>" }`. Common codes:

- `unauthorized` (`401`): missing/invalid Bearer API token
- `signed_out` (`401`): no active session on `/api/me`
- `forbidden` (`403`): insufficient role, cross-site write, or invalid bootstrap secret
- `invalid_link` (`403`): wrong, reset, or expired team link / recording token
- `invalid_handoff` (`403`): invalid, expired, replayed, or revoked handoff token
- `not_found` (`404`): unknown room, file, recording, or disabled optional endpoint
- `name_taken` / `recording_unfinished` / `already_set_up` / `full` / `closed` (`409`)
- `invalid_theme` / `invalid_settings` / `invalid_title` / `invalid_name` (`400`)
- `length_required` (`411`), `too_large` (`413`), `locked` (`429`)
- `meeting_service_unavailable` (`502`), `recordings_not_configured` (`503`)
