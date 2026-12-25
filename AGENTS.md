# Projammr — Agent Guidelines

Projammr is a music project management app (projects → collections → tracks → sessions) in a Bun + Turborepo monorepo.
This document keeps the codebase **minimal, elegant, and proper**. Per-app detail lives in each app's `CLAUDE.md` and
in `docs/agents/`; contribution process is in `CONTRIBUTING.md`.

## Architecture

- **`apps/server`** — Hono REST API (`:8080`, `/api`), PostgreSQL + Drizzle ORM, Better Auth (cookie sessions +
  `bearer()` for dit), OpenAPI-first (`hono-openapi`). `src/app.ts` builds the app; `src/server.ts` listens.
  Entities register through `src/entities/index.ts`.
- **`apps/client`** — Next.js 16 (App Router, RSC-first, React 19, Tailwind v4). Uses `@workspace/api` (`openapi-fetch`).
  `/project/*` routes are guarded by `src/proxy.ts` and dispatched via `src/lib/route-parser.ts` → `src/modules/`
  (no file-based routes under `/project/[projectId]`).
- **`apps/desktop` & `crates/dit-projammr`** — Projammr Desktop (Tauri 2 menu bar app) and Projammr's `dit-projammr`
  extension crate in the root Cargo workspace (`Cargo.toml`, AGPL-3.0-only), consuming generic `dit` crates
  (`dit-core`, `dit-daws`, `dit-daw-ableton`, `dit-cli`, `dit-ipc`, `dit-daemon`) from `backshelf/dit` by release tag
  (`v0.1.0`, Apache-2.0) and `@backshelf/dit-wasm` via its GitHub release tarball (enforced by `bun run check:dit-pin`).
- **`apps/web`** — Static Astro + Starlight marketing site and docs deployed to GitHub Pages; reads committed OpenAPI
  specs in `apps/web/openapi/` at build time.
- **`apps/e2e`** — Docker Compose smoke check and Playwright + axe suite.
- **`packages/*`** — `@workspace/ui` (shadcn/ui + `globals.css` tokens), `@workspace/api` (generated `v1.d.ts`
  gitignored, `enums.ts` committed), `@workspace/dsp` (Rust/WASM audio analysis), `@workspace/session-diff`,
  `@workspace/settings`, `@workspace/media`, `@workspace/security-headers`, `@workspace/release`, `@workspace/demo`,
  `@workspace/test`, plus `eslint-config` and `typescript-config`.
- **`extensions/ableton`** — Standalone Ableton Live extension (outside Bun workspaces).

### Read first

- **Any area:** read the matching reference in `docs/agents/` (`server-api.md`, `db.md`, `client.md`, `packages.md`,
  `dit.md`, `web.md`, `monorepo.md`, `testing.md`, `docker.md`, `ci.md`) and update it in the same change when structure changes.
- **Next.js code:** read `apps/client/node_modules/next/dist/docs/` (`proxy.ts`, async `params`, Turbopack).
- **`/project/*` URLs:** extend `apps/client/src/lib/route-parser.ts` and `src/modules/`.
- **Any UI (client, dit app, share page):** read `DESIGN.md` and `PRODUCT.md`.

## Principles

- **DRY & placement:** search before writing; extract shared patterns into `@workspace/ui`, `@workspace/api`, or
  shared entity machinery rather than special-casing one module. Comments like "mirrors X" or "keep in sync with X"
  are stop signs — share the code instead.
- **Modularity & type-owned dispatch:** default to per-variant modules behind a uniform interface/registry
  (`apps/server/src/entities/` is the model). Avoid consumer-side `switch (kind)` or `if (type === ...)` branches;
  put variant knowledge on the type.
- **Ownership & server authority:** Postgres (`apps/server/src/db/schema/`) is the source of truth; data flows
  server → client and mutations go up through API routes. State belongs to the object it describes. Never keep a
  hand-synced client cache of server state or duplicate server computations in the client.
- **Engineering & comments:** fix root causes instead of layering workarounds. Credit borrowed code/algorithms with
  author and URL at the top of the file (or inline). Comment what the code does and why as it stands — never plan
  steps or before/after framing ("new", "now", "previously").
- **Pre-release (no backwards compatibility):** make breaking API and schema changes directly and update every
  producer and consumer in one pass — no legacy shims or format upgrade paths. Schema changes still go through
  Drizzle migrations (`bun run generate` / `bun run migrate` in `apps/server`).

## Testing

- Every feature needs a test; every bug gets a regression test written first (verified failing on unfixed code).
- Assert behaviour, never elapsed wall time (`performance.now()` / `Date.now()` deltas). Wait on promises, events,
  or `waitFor`. Suites default to `--timeout=30000`.
- `bun test` everywhere with shared helpers from `@workspace/test`. Run `bun run test` from the root for all
  non-server suites and `cd apps/server && bun run test` against live Postgres.

## Gates

Run `bun run typecheck` mid-iteration; run full gates before pushing or opening a PR:

```bash
bun run lint       # turbo lint (eslint-plugin-only-warn locally; CI runs lint:ci with --max-warnings 0)
bun run typecheck  # turbo typegen (offline) + bun check per workspace — the real local gate
bun run build      # turbo build across apps and packages
bun run knip       # unused files/exports/deps (run after typecheck writes v1.d.ts; use /** @public */ for tool-read exports)
bun run test       # every suite except server
cd apps/server && bun run test   # live Postgres; every file on a database of its own
bun run format     # Prettier + Tailwind plugin
```

- Never hand-edit generated files: `packages/api/src/v1.d.ts` (gitignored), `packages/api/src/enums.ts`, and
  `apps/web/openapi/{api,auth}.json`. After any server route or enum change, run `bun run typegen` and commit
  changed `enums.ts` and `apps/web/openapi/*.json`.
