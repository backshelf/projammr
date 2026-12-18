# Reference: Monorepo root & conventions

_Updated 2026-11-30._

Sibling references split out from here:

- `docs/agents/testing.md` — `bun test`, `apps/e2e` smoke & Playwright/axe, `.env`, local dev servers, and worktrees
- `docs/agents/docker.md` — `Dockerfile`, Compose stacks, Caddyfile, Tailscale override, and `.dockerignore`
- `docs/agents/ci.md` — GitHub Actions (`ci.yml`, `upgrade.yml`, `desktop-package.yml`, `release.yml`, `pages.yml`), secrets, and Dependabot

## Layout

```
projammr-monorepo/            Bun 1.4.5 workspace (`packageManager` pin), turbo ^2.11.13 (Docker builds on oven/bun:1.4.5-slim)
├── apps/client               Next.js 16.4.6 frontend (`bun --bun next dev`)
├── apps/server                Hono REST API, port 8080, mounted at /api
├── apps/desktop               Projammr Desktop: Tauri 2 shell in `src-tauri/` (member of root `Cargo.toml`), React panel in `src/` (Vite); `dit.md` "The app"
├── apps/web                   Astro 7 + Starlight static site: the marketing pages and the docs (`web.md`)
├── apps/e2e                   the compose stack driver, the boot smoke check and the Playwright browser suite (private workspace, no `test` script)
├── crates/dit-projammr        Projammr-specific Rust extension crate & `dit-projammr` CLI (AGPL-3.0-only, root `Cargo.toml`, depending on `backshelf/dit` by release tag)
├── packages/ui                @workspace/ui — shadcn/ui (radix-mira), heavy shared lib
├── packages/api                @workspace/api — shared API types + openapi-fetch client + auth-client
├── packages/dsp               @workspace/dsp — Rust → WebAssembly audio maths (pkg/dsp.wasm) and its TypeScript loader
├── packages/media             @workspace/media — shared audio format metadata and helpers
├── packages/security-headers  @workspace/security-headers — the response headers the API and the web app both send
├── packages/session-diff      @workspace/session-diff — the save-to-save diff model, pure TypeScript shared by the server and the client
├── packages/settings          @workspace/settings — the settings registry: every setting's declaration and the resolver
├── packages/release           @workspace/release — the version sync and release scripts (exports nothing)
├── packages/demo              @workspace/demo — the screenshots' demo catalogue, its seed and snapshot/restore
├── packages/test              @workspace/test — bun:test stubs shared across suites
├── packages/eslint-config     @workspace/eslint-config
├── packages/typescript-config @workspace/typescript-config
├── .env.example               template for the root .env docker-compose reads (Postgres creds, secrets, URLs)
├── extensions/ableton/        Ableton Live 12.4.5+ / 13 JS/TS extension (outside Bun workspaces while the beta SDK `.tgz` in `vendor/` is private & gitignored)
├── fixtures/ableton/          Ableton `.als` contract fixtures used by Projammr Rust, server, and demo tests
├── fixtures/covers/           four cover images used as accent-extraction fixtures (copied into apps/web/src/assets/covers/)
├── docs/agents/               the area references for coding agents (these files)
├── docs/screenshots/          the JPEGs the READMEs embed (1600 px desktop, 585 px phone); demo data seeded through
│                              the API under a throwaway account, never the owner's catalogue; `.dockerignore`d
└── .claude/                   local Claude Code harness (gitignored on backshelf repos; not required to contribute)
```

Root README is real (repo summary + prerequisites). The client dev script (`apps/client/package.json`) is plain
`next dev`.

Every build needs Rust as well as Bun: `packages/dsp/rust/rust-toolchain.toml` pins 1.97.1 with the
`wasm32-unknown-unknown` target, clippy and rustfmt (rustup installs them on the first `cargo` run there), and
`wasm-opt` 116 or later has to be on `PATH` (`cargo install wasm-opt`, or the distribution's `binaryen`). A
missing tool fails `bun run build` with the tool's own message.

## Root scripts

`build|dev|lint|format` → `turbo <same>`. `typegen` → `turbo typegen`. `typecheck` → `turbo typegen typecheck`.
`test` → `turbo run test --filter=!server` (see `docs/agents/testing.md`). Two more scripts exist only for the
workflow: `lint:ci` → `turbo lint -- --max-warnings 0` (CI's zero-warning gate), `test:ci` → `turbo run test
--filter=!server --concurrency=1` (one package at a time, see `docs/agents/ci.md`) and `audit` → `bun audit`
with the advisory ignore (`docs/agents/ci.md`); `knip` runs knip over the whole repository (Formatting / linting
below). The product version lives in the root `package.json`;
`version:sync` (`bun packages/release/src/sync-version.ts`) writes it into every workspace manifest, `packages/dsp/rust/Cargo.toml`,
the `projammr_dsp` entry of `packages/dsp/rust/Cargo.lock`, the `[workspace.package]` version of root `Cargo.toml`, the `dit-projammr` and `projammr-desktop` entries of root `Cargo.lock`, and each workspace's entry under `"workspaces"` in `bun.lock`, `version:check` is the same with `--check` (writes nothing, exits non-zero
listing the files that differ), and `release <x.y.z | x.y.z-rc.N>` (`packages/release/src/release.ts`) bumps the root, syncs,
dates the changelog's `## [Unreleased]` section, commits `chore(release): x.y.z` and tags `vx.y.z` without pushing
(see `packages/release` in `packages.md`). Every workspace that declares `format` is reached by `turbo format`; a workspace without one is skipped
silently. Root devDeps: knip 6.51.0, prettier ^3.10.2, prettier-plugin-astro ^1.1.2, prettier-plugin-tailwindcss
^0.8.1, turbo ^2.11.13, typescript ^7.1.0-dev.20261202.1.

## turbo.json

- `globalEnv`: 27-var allowlist turbo hashes into task caching (server + client runtime config — DATABASE_URL,
  BETTER_AUTH_SECRET/URL, NOTES_MASTER_KEY, INTERNAL_API_URL, MAX_UPLOAD_MB, FFMPEG_PATH, etc. — and the
  site's `WEB_PORT`).
- `build`: dependsOn `^build` and `server#typegen`, inputs `["$TURBO_DEFAULT$", ".env*", "!**/*.test.{ts,tsx}", "!**/test-support.{ts,tsx}"]`, outputs
  `[".next/**", "!.next/cache/**", "!.next/dev/**", "dist/**", "public/dsp-processor.js"]`.
- `lint`/`format`/`typecheck`: dependsOn same-named upstream, no outputs.
- `typegen`: outputs `["../../packages/api/src/v1.d.ts", "../../packages/api/src/enums.ts"]` (relative to
  `apps/server`, where the task runs). Inputs add `packages/settings`, `packages/media`, and `packages/session-diff`'s
  `package.json` and `src/**` (minus tests) to `$TURBO_DEFAULT$` so schema/registry changes invalidate cached typegen.
- `@workspace/dsp#build`: inputs `package.json`, `scripts/build.ts`, `rust/**` minus `rust/target/**`; outputs
  `pkg/**`. turbo names a package task by package name, and a `pkg#task` entry inherits nothing from the generic
  task, so it carries its own inputs and no `server#typegen` edge. `client#build` and `server#build` reach it
  through `^build`.
- `web#build`: dependsOn `[]` and outputs `dist/**`, so `apps/web` builds with no typegen, secret or wasm
  (`docs/agents/web.md`). With no dependency task in its hash, its inputs name what the build reads from outside
  `apps/web`: `$TURBO_DEFAULT$` plus `packages/ui` and `packages/session-diff`'s `package.json` and `src/**` (minus
  tests), and the root `.env.example`, `docker-compose.yml` and `docker-compose.tailscale.yml` the environment
  reference imports raw. A new import from outside the package needs a `$TURBO_ROOT$/…` input here, or a cache hit
  replays a stale `dist/`.
- `web#typegen`: `cache: false`, outputs `openapi/**`. Root `bun run typegen`, and so root `bun run typecheck`,
  rewrites `apps/web/openapi/*.json` from the server's in-process spec on every run.
- `test`: `cache: false`, dependsOn `^build`, so every suite that depends on `@workspace/dsp` runs after the wasm
  is built. `^build` builds a task's dependencies, not the package itself, so `@workspace/dsp#test` has its own
  entry: `cache: false`, dependsOn `build`. Through `@workspace/api`'s devDependency on `server`, `^build` also
  pulls `server#build` and `server#typegen` into `bun run test`, so the test run needs `BETTER_AUTH_SECRET` and
  `NOTES_MASTER_KEY` (locally from `apps/server/.env`).
- `web#test`: `cache: false`, dependsOn `^build` and `build`: its links test reads the built `dist/`, so
  `bun run test` builds the site first.
- `dev`: `cache: false`, `persistent: true`, dependsOn `^build`. `ui: "tui"`.

## Workspaces and lifecycle scripts

- Workspace globs (root `package.json` `workspaces`): `packages/*`, `apps/*`; one `bun.lock` at the root; the
  isolated linker (`node_modules/.bun/` store, per-workspace symlinks into it). `@backshelf/dit-wasm` is installed from `backshelf/dit`'s GitHub release tarball pinned to the same tag as root `Cargo.toml` (verified by `bun run check:dit-pin`).
- `trustedDependencies` (root `package.json`): esbuild — the only third-party package
  whose postinstall Bun runs. wordpos is not among them, which is why `apps/server`'s own `postinstall`
  builds its WordNet index (see `docs/agents/testing.md`).
- `bun install --frozen-lockfile` accepts a checkout with a workspace missing (it notes the skip) as long as no
  remaining workspace depends on it; the Dockerfile relies on that to leave `apps/desktop` out.
- `apps/desktop` is a Bun workspace (`desktop`) whose Tauri Rust shell (`src-tauri/`) shares the root Cargo workspace (`Cargo.toml`, alongside `crates/dit-projammr`, with `[workspace.dependencies]` pinned to `backshelf/dit` by release tag). Its `build` is `vite build && bun run typecheck` and never compiles Tauri, so the
  ubuntu jobs and the Docker image never need webkit; `dev`, `package` and `lint:rust` run Tauri or clippy over it. Root `bun run dev` (`turbo dev`) starts `tauri dev` for it. Root `Cargo.toml` and `Cargo.lock` carry the product version (`version:sync`).
- Root `.npmrc` is **empty** (0 bytes).

## Licence and notices

Projammr is AGPL-3.0-only: the text is the root `LICENSE`, declared as `"license": "AGPL-3.0-only"` in the root,
`apps/*`, `crates/dit-projammr`, `extensions/ableton`, and Projammr `packages/*` manifests (including `packages/dsp/rust/Cargo.toml`).
Generic `dit` crates and `@backshelf/dit-wasm` live in the external Apache-2.0 [`backshelf/dit`](https://github.com/backshelf/dit) repository and are pinned by release tag (verified by `bun run check:dit-pin`). A new Projammr workspace's `package.json`
carries `"license": "AGPL-3.0-only"`. `THIRD_PARTY_NOTICES.md` holds the notices for bundled data, binaries and
fonts. The licences of every third-party package in the desktop app's bundle are listed in the app's own notices.

## Formatting / linting

- `.prettierrc`: semi true, double quotes, 2-space, LF, trailingComma es5, printWidth 80,
  prettier-plugin-astro (with an `astro` parser override for `*.astro`) and prettier-plugin-tailwindcss with
  `tailwindStylesheet: packages/ui/src/styles/globals.css`, `tailwindFunctions: ["cn", "cva"]`.
- `.prettierignore`: dist/, node_modules/, .next/, .turbo/, coverage/, bun.lock.
- Linting is per-workspace ESLint 10 flat `eslint.config.js` files (`apps/client/eslint.config.js`,
  `packages/ui/eslint.config.js`, etc.), built on `@workspace/eslint-config` (`./base`, `./next-js`,
  `./react`, `./react-internal`, `./design-tokens`, `./react-hooks`, `./typescript` exports). There is no
  root ESLint config.
- `knip.jsonc` (root) configures knip over every workspace: unused files, exports, types, duplicate exports and
  dependencies. Knip's plugins find most entries (Next, Astro, Playwright, the test files, anything a
  `package.json` script runs); the config names the rest (the server's backfills and scripts, client service worker and Turbopack loaders, `apps/e2e` entry scripts, and `apps/desktop`'s theme script) and
  lists each false positive with the reason beside it. An export used only in its own file is a finding: drop the
  `export`. An export only a tool reads (a drizzle `pgEnum` in `apps/server/src/db/schema/`) carries a
  `/** @public … */` tag instead.

## TypeScript

Root `tsconfig.json` just extends `@workspace/typescript-config/base.json`:

- `base.json`: strict, ES2022, NodeNext module/resolution, `noUncheckedIndexedAccess: true`, declaration+map,
  isolatedModules, skipLibCheck.
- `nextjs.json`: + next plugin, ESNext/Bundler, jsx preserve, noEmit, `declaration: false`, `declarationMap: false`. `react-library.json`: jsx react-jsx.
- Every workspace is on typescript `^7` but `apps/web`, which pins a 7.1 nightly for its `.astro` content mapper
  (`docs/agents/web.md`'s **Typecheck**).
- `apps/server` has two configs: `tsconfig.json` (editor and `src`-only settings; `bun run build` is two
  separate `bun build` invocations — `src/server.ts src/db/migrate.ts src/lib/audio-analysis-worker.ts src/lib/dit-worker.ts --outdir=dist`,
  giving `dist/server.js`, `dist/db/migrate.js`, `dist/lib/audio-analysis-worker.js`, and `dist/lib/dit-worker.js`, then
  `scripts/reset-link.ts scripts/make-admin.ts scripts/rotate-notes-key.ts scripts/migrate-storage.ts scripts/ingest-external-images.ts --outdir=dist/scripts`
  for the CLI scripts (`docs/agents/server-api.md`'s **Mail**, **Notes**, and **Storage**) — kept separate because folding extra entry points
  into one `bun build` call re-roots `--outdir` at their common parent instead of `src/`; no type check
  either way) and `tsconfig.typecheck.json` (`bun run typecheck` → `bun check -p tsconfig.typecheck.json`) — it
  does not extend the shared preset.
- Every package's `tsconfig.json` includes its own test files, so `bun run typecheck` covers them and the
  language server resolves them against the package rather than falling back up the tree. `apps/client` also
  carries `tsconfig.build.json` (selected by `next.config.ts`'s `typescript.tsconfigPath` for production
  builds): it extends `tsconfig.json`, excludes test files and `.next/dev` (matching `.dockerignore`), and
  enables `incremental: true` so Next.js stores `.tsbuildinfo` under `.next/cache`, cutting `tsgo` time and
  peak Go heap on both local and Docker builds without skipping production type checking.

## .mcp.json

- `next-devtools`: stdio, `npx -y next-devtools-mcp@latest`.

Machine-specific servers (an IDE's MCP on a local port, a locally hosted Projammr MCP) belong in the user-level
config, not here.

## Local harness: `.claude/` (gitignored)

`.claude/` is gitignored on `backshelf/projammr` (`.gitignore`) and stays local to the maintainer's machine rather
than being committed to the repository. Contributors do not need it: all gates run through the root `package.json`
scripts (`bun run lint`, `bun run typecheck`, `bun run build`, `bun run knip`, `bun run test`, and
`cd apps/server && bun run test`).

Project-scoped agent skills live in `.agents/skills/` (tracked by `skills-lock.json` — e.g. `better-auth-*`,
`baseline-ui`/`fixing-*`, `vercel-*`, `tailwind-design-system`, `typescript-advanced-types`). Don't hand-edit
installed skills; they are managed by their upstream skill installer.

On machines where the maintainer's local `.claude/` harness is installed, it provides optional hooks and scripts such
as `scripts/run-gates.ts` (cross-platform queued local gate runner, with `scripts/run-gates.sh` as a thin shim),
`hooks/worktree-setup.sh` / `hooks/worktree-db.sh` (worktree bootstrap and per-worktree database management), and
`hooks/format-on-edit.sh`.

## Gotchas list

1. Semicolons are ON (prettier `semi: true`).
2. Bun as PID 1 ignores SIGTERM unless the program installs a handler; `server.ts` has one, and compose's
   `init: true` covers reaping of the media children.
3. `enums.ts` is committed and `v1.d.ts` is gitignored — run root `bun run typegen` after server route/enum
   changes and commit `enums.ts` with the change; a fresh worktree needs `typegen` before anything imports
   `v1.d.ts`. Turbo's cache is keyed on inputs, not on the worktree, so in a fresh worktree root
   `bun run typegen` can report `FULL TURBO` and replay another worktree's log without writing `v1.d.ts`
   there; `cd apps/server && bun scripts/generate-api.ts` writes it unconditionally.
4. packages/ui is heavy: radix-ui + shadcn + recharts + sonner + Blocknote + `@backshelf/icons`.
5. `components.json` in apps/client: style radix-mira, icons tabler, aliases → @workspace/ui; extra registries
   `@canvas-ui`/`@blocks-so`. shadcn add targets `-c apps/client`; components land in `packages/ui/src/components`.
6. Server gitignores `/static/` — uploaded content is local-only outside Docker (the `static-data` volume
   covers it inside Docker).
7. WebStorm MCP port is hardcoded; next-devtools MCP is the one actually enabled day to day.
8. `git worktree add -b feat/x/y` fails when branch `feat/x` already exists (git refuses a ref nested
   under a branch name) — use `feat/x-y` instead.
9. `bun run <script> -- --flag` strips the `--`, so a turbo-wrapped script receives the flag itself and rejects it.
   To reach the per-workspace tool, run turbo directly (`bunx turbo lint -- --max-warnings 0`) or add a root
   script that does (`lint:ci`).
10. `packages/dsp` is the workspace with a WASM `build` script and turbo `outputs` (`pkg/**`). Its
    `pkg/dsp.wasm` binary is never committed, so anything that runs its code outside turbo builds it first (the server
    suite, a fresh worktree), and every Dockerfile stage that copies `packages/dsp` source also copies `/pkg`
    from `build-dsp` (`@backshelf/dit-wasm` ships prebuilt in its release tarball installed by `bun install`). `rust-toolchain.toml` pins an exact patch release (`1.97.1`): rustup matches toolchains by
    name, and the official Rust image names its toolchain `1.97.1`, so a `1.97` channel would download a second
    toolchain inside `rust:1.97.1-slim-trixie`. `wasm-opt` 116 refuses Rust's output unless run with
    `--enable-bulk-memory` (plus `simd`, `nontrapping-float-to-int`, `sign-ext`, `mutable-globals`,
    `reference-types`, `multivalue`). `lint:ci` appends `--max-warnings 0` to the end of the package's lint script,
    which is why ESLint runs after clippy there. `next.config.ts` has no `turbopack`/`webpack` block and no
    `serverExternalPackages`.
