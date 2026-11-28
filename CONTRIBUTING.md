# Contributing

Thank you for contributing to Core7 Meet.

## Toolchain

Node.js 22 and pnpm 12 are pinned in `mise.toml` (and `packageManager` in `package.json`). After cloning:

```sh
pnpm install --frozen-lockfile
```

## Verification

Run the fast gate before opening a pull request:

```sh
pnpm check   # Biome check, wrangler types check, tsc -b, and Vitest Worker tests
pnpm build   # Verify the client and Worker bundle builds cleanly
```

To auto-format files with Biome:

```sh
pnpm format
```

When changing the join path, RealtimeKit configuration, or in-call presentation code, also run a live two-browser smoke test against local dev or a staging Worker:

```sh
pnpm smoke <team-link> [owner-session-file]
```

## Pull requests

1. Branch from `main`.
2. Keep changes focused and add or update tests in `worker/` for behavior changes.
3. Run `pnpm check` and `pnpm build` so CI passes cleanly.
4. Keep secrets, personal emails, and account IDs out of code, tests, and config templates.

By contributing, you agree that your contributions are licensed under the [Apache License 2.0](LICENSE).
