# Working in core7meet

Read `README.md`, `docs/SELF_HOSTING.md`, and `docs/ARCHITECTURE.md` first.

## Stage: iterate

Core7 Meet is an open-source small-group video meeting app built on Cloudflare
Workers, Durable Objects, R2, and Cloudflare RealtimeKit. Compatibility with
superseded local state formats is not required unless noted in migration docs.

## Product boundaries

- Keep it simple for a small group: join from a link without an account, few
  controls, one screen share at a time. Reliability, call quality and low
  friction come before features.
- Build on Cloudflare: Workers and Cloudflare Realtime (RealtimeKit). Frameworks
  and libraries may change when that serves the above.
- Only the owner creates rooms and invites guests; see `docs/ARCHITECTURE.md`.
- Preserve Apache-2.0 licensing and attribution (`LICENSE`, `NOTICE`).

## Working here

- Keep implementation work on a feature branch and use a pull request.

### Configuration and validation

- **Layout.** `README.md` describes it. `docs/SELF_HOSTING.md`,
  `docs/CUSTOMIZATION.md`, `docs/API.md`, and `docs/ARCHITECTURE.md` cover
  deployment, branding, API contracts, and runtime behavior.
- **Configuration.** `wrangler.jsonc` is the Worker template (`wrangler.example.jsonc`
  is the full production reference). Run `pnpm types` after changing it.
- **RealtimeKit.** It owns meetings and participants, and the presets in
  `realtimekit/` (`host.json`, `guest.json`) own roles and call quality.
  Provision or update them with `pnpm setup`. Check current Cloudflare
  documentation before changing APIs or dependencies.
- **Secrets.** Keep them out of source control, command arguments and browser
  bundles; use stdin.
- **Install:** `pnpm install --frozen-lockfile` (Node.js 22).
- **Fast gate:** `pnpm check`. Verify the bundle with `pnpm build`.
- **Live call:** `pnpm smoke <team-link>` runs a real two-person call in
  headless browsers. Use it after changing the join path or the meeting page.
  Never claim a call works on real devices from it, unit tests or a build alone.

`t3.json` offers install, dev, check and build actions. The install action must
block agent startup (`runOnWorktreeCreate: true`, `async: false`).

## Shared guidance

If the Core7 Way MCP server is available, start each task with its `context`
tool using project `core7meet` and a short, non-sensitive description.
Use `get` with the returned revision for relevant guides and Skills. Refresh
context if the revision changes. This project's instructions take precedence.
If Way is unavailable, continue with this guide.
