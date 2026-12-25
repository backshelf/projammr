# Reference: Testing, env & worktrees

_Updated 2026-12-25._ Split from `docs/agents/monorepo.md`. See also `docs/agents/docker.md` and `docs/agents/ci.md`.

## Testing

Every package runs `bun test` from its own `test` script (`bun test --parallel`: files spread over workers, each in
a fresh global, so one file's `mock.module` or stubbed global never reaches another). turbo's `test` task is
uncached. A bare `bun test` at the root finds nothing on purpose (root `bunfig.toml` ignores `apps/**` and
`packages/**`): it would skip each package's `bunfig.toml` preloads and share one global across every file. Root
`bun run test` covers client, web (after building it), ui, api, dsp (whose script runs `cargo test` before
its `bun test`) and demo; web and demo run plain `bun test` (neither mocks a module). turbo runs with `--continue`,
so a package that fails (dsp without a Rust toolchain, say) stops no other suite, and the summary names it. The server
suite needs a live Postgres, so it runs on its own — `cd apps/server && bun run test`; no port is bound (see **Server
suite**). `packages/test`
(`@workspace/test`) holds the stubs `bun:test` lacks: `globals` (`stubGlobal`/`unstubAllGlobals`), `env` (`stubEnv`/`unstubAllEnvs`), `timers`
(`advanceTimersByTimeAsync`, which lets promises settle between fake-timer ticks) and `wait-for` (`waitFor`).
`bun:test` matchers are typed against the received value, so a loosely typed expectation needs
`expect<unknown>(…)`; `expect(p).rejects` blocks until `p` settles, so under fake timers assert it after
advancing.

### Server suite

`scripts/run-tests.ts` creates and migrates one database per run, claims a copy of it with an administrator, and preloads
`src/test/isolate-file.ts` ahead of every file, which copies the claimed one (about 60 ms) and makes a storage directory
(`STATIC_ROOT`) for that file alone. So no file sees another's rows, locks or instance settings, no run sees an earlier
one's, and files that change the whole instance run beside the rest. `withMigratedDatabase` copies the unclaimed one.
The database `DATABASE_URL` names is only connected to. Everything is dropped at the end; a run that was killed is
cleaned up by the next one an hour later. Arguments pass to `bun test`: `bun run test ./src/routes/notes.test.ts`, or
`bun run test --changed=master` for only the files a branch reaches. The slowest files start first, by the times the
last run left in the untracked `.test-timings.json`.

It uses half as many workers again as there are cores, up to eight, each with a pool of eight connections. Two runs at
once can pass Postgres's default 100: start a shared server with `-c max_connections=300`. `STATIC_ROOT` is separate for
a second reason: the storage audit deletes files no row names, and a run's database names none of a developer's uploads.
A bare `bun test` skips all of this and runs on `DATABASE_URL`, where rows pile up from run to run. `test:smoke` does so
on purpose, on a migrated release baseline.

`test/directory-modes.ts` says whether a `chmod` can refuse a write; it cannot as root, which is what a container is.

`apps/e2e` has no `test` script, because turbo's `test` runs on every gate and its checks need a running stack. Its
smoke (`src/smoke.ts`) proves the shipped compose stack boots and serves the path every install takes, through the
proxy over its own local CA: the first sign-up is the instance admin and a second is refused, a project and a track
are created, a generated WAV is uploaded and linked, the queued `audio_analysis` job reaches `done`, the file comes
back under `/media`, and `/api/health` reports a version. `src/stack.ts` runs the stack (`up [--build]`, `logs`,
`down [--images]`) under the compose project `projammr-e2e` with its own generated env file, never the root `.env`.
Locally: `E2E_HTTP_PORT=18080 E2E_HTTPS_PORT=18443 bun apps/e2e/src/stack.ts up --build`, then
`E2E_BASE_URL=https://localhost:18443 E2E_CA_FILE=apps/e2e/.stack/ca.crt bun apps/e2e/src/smoke.ts`, then
`bun apps/e2e/src/stack.ts down --images` (`apps/e2e/CLAUDE.md`).

The same workspace holds the browser suite, Playwright with Chromium and WebKit against that stack, run by
`bun run test:e2e` in `apps/e2e` (the script exists there and not as `test`, for the same reason). Nine specs across
three projects (`setup`, `chromium`, and `webkit` for `overlay-back.spec.ts`): the
first sign-up through the UI (Playwright's `setup` project: it asserts the account is the instance admin and saves
its session, which every other project loads); creating a project, a collection and a track; the
sidebar following a move between projects by link (`project-switch.spec.ts`); a sign-in typed before the
page's scripts have run (`early-input.spec.ts`); uploading a WAV to a
track and playing it in the player; a comment left at a seeked position whose timecode moves the playhead back
(`timecoded-comment.spec.ts`); the tracks table walked with Tab and the arrow keys alone, an edit and a picker opened
with Enter and left with Escape (`tracks-keyboard.spec.ts`); a share link opened signed out, where a guest comments
and the owner then sees it (`share-guest-comment.spec.ts`); an invite accepted by a second account that
registers through it and appears in the members list (`invite.spec.ts`); and Back-button dismissal of overlays and
drawers (`overlay-back.spec.ts`, exercised on both Chromium and WebKit). Each spec ends by running axe (`@axe-core/playwright`) over its final
page through `expectNoSeriousViolations`, which fails on any serious or critical violation. The suite needs a fresh
stack, since only the first sign-up on an instance is accepted: `stack.ts down` then `up` before every run, with
`E2E_BASE_URL` naming the proxy (`https://localhost:18443` when the ports are remapped as above).

## Env / running things

- `.env.example` (root, committed): copy to `.env` at the repo root for `docker compose` — POSTGRES_USER/PASSWORD/DB,
  PROJAMMR_VERSION (commented out; which release of the api and web images the stack pulls, `latest` unset),
  BETTER_AUTH_SECRET, NOTES_MASTER_KEY (both `openssl rand -base64 32`, required — compose fails fast without
  them), PUBLIC_HOST (default `localhost`; the one name the stack is opened by, from which compose derives
  every `https://` URL: BASE_URL, BETTER_AUTH_URL, CLIENT_URL; the web app reads its own origin from each request),
  commented-out TRUSTED_ORIGINS/INTERNAL_API_URL/TRUSTED_PROXY_HOPS/TLS_MODE/MAX_UPLOAD_MB/
  MEDIA_CONCURRENCY/SAVE_CONTENT_RETENTION_DAYS/JOB_RETRY_DELAY_MS with explanations, and commented-out SMTP_URL/MAIL_FROM: unset means
  the instance sends no mail at all (reset/verification/change-email/invite mail hide themselves, and
  password recovery falls to the instance admin — `POST /admin/users/:id/reset-link` or `bun dist/scripts/reset-link.js <email>`), see `docs/agents/server-api.md`'s **Mail**; commented-out
  MAX_PROJECT_GB/MAX_USER_GB (unset means no storage cap).
  `apps/server/.env` (gitignored, for running outside Docker) is separate and stays as-is.
- Per-app env files are gitignored: `apps/server/.env` (DATABASE_URL, CLIENT_URL), `apps/client/.env`
  (INTERNAL_API_URL, the API's address for server-side calls and the `/api` forward, default
  `http://localhost:8080`; API_URL; BETTER_AUTH_SECRET).
- **Server heap:** the pronouncing dictionary (`apps/server/src/lib/pronunciation.ts`) adds ~60 MB resident heap
  once warmed, built lazily after `Bun.serve` in `server.ts`. `wordpos`'s postinstall writes its
  `fast-index.*.json` into `wordnet-db`'s `dict/`, and throws without them — and Bun never runs it, since wordpos
  is not a trusted dependency. `apps/server`'s `postinstall` (`scripts/ensure-wordnet-index.mjs`) generates the
  files when missing; the Dockerfile's `prod-deps` stage copies that script in so it runs there too.
- Every package script runs its tool on Bun: `bun --bun <tool>` (next, eslint, prettier, drizzle-kit)
  where Bun has no replacement of its own, and Bun's own where it does (`bun test`,
  `bun build`, `bun check`, `bun --watch`, `bun <script>`). The type check is `bun check` in every workspace
  but `apps/web`, whose `.astro` files need tsc's content mapper (`web.md`'s **Typecheck**).
- Server: `bun run dev` → `bun --watch src/server.ts` (:8080, or `PORT`). Client: `bun run dev` →
  `bun --bun next dev` (:3000, or `PORT`/`-p`). Site: `bun run dev`
  → `astro dev` (:4321, or `WEB_PORT`, which `astro.config.ts` reads in place of `PORT`). `PORT` is in
  turbo's `globalEnv`, but `turbo dev` hands both tasks one environment and both read it, so anything running
  the pair on non-default ports has to start them separately (see **Worktrees**).
- Root `bun run typegen` = `turbo typegen` → `apps/server` runs `bun scripts/generate-api.ts` offline (in-process
  `app.request("/api/openapi")`, no port, no DB) and writes `packages/api/src/v1.d.ts` + `enums.ts`;
  `enums.ts` is **committed**, `v1.d.ts` is gitignored. Root `bun run typecheck` = `turbo typegen typecheck`.
  Drift gate before committing a route or enum change:
  `bun run typegen && git diff --exit-code packages/api/src/enums.ts`.
- Server `bun run generate` = `drizzle-kit generate`; `bun run migrate` = `bun src/db/migrate.ts` (drizzle-orm's
  migrator in `src/db/migrator.ts`, which also owns the migrations folder path `drizzle.config.ts` imports).

## Worktrees

A worktree is set up with `.claude/hooks/worktree-setup.sh <path> [--db <suffix>]` (local `.claude/` harness).

- **Ports:** the main checkout runs on `:3000`, `:8080` and `:4321`. A second checkout's servers are started
  one by one with their own `PORT`/`WEB_PORT`, not through turbo, which would hand the API and the client one
  environment when both read `PORT`.
- **Env that has to move together:** the browser only ever talks to the client origin (`proxy.ts` forwards
  `/api/*` and `/.well-known/*`, which is what keeps the session cookie first-party), so `apps/client/.env`
  gets `INTERNAL_API_URL`/`API_URL` at the API's port and `apps/server/.env` gets
  `BETTER_AUTH_URL`/`TRUSTED_ORIGINS` at the client's. `worktree-setup.sh` points those at the API, which is
  right for a worktree that only runs the gates.
- **Database:** `pj-dev-pg`, a plain container on `localhost:5432`. Not compose's `db` service, which publishes
  no port and so cannot be reached from a dev server on the host. A worktree's database is
  `projammr_<suffix>` (`worktree-db.sh`). Run `pj-dev-pg` on the Postgres major `docker-compose.yml`'s `db`
  service pins (17), which is what CI's `server` job and the shipped image run: majors differ in behaviour a
  test can pin (18 reports a refused `ON DELETE RESTRICT` as `23001`, 17 as `23503`). `worktree-db.sh` warns
  on every call when the server's major is not the pinned one. A pool under 6 connections starves the
  lock-race tests in `apps/server/src/routes/assets.test.ts`, which hold five at once.
- **Memory**, not ports, is what parallel dev servers exhaust. On macOS the ceiling is Docker Desktop's VM as
  well as the host: `pj-dev-pg` and every worktree's suite share its memory with whatever else runs in Docker.
- **Turbo cache:** every worktree shares the main checkout's `.turbo/cache`, and turbo never evicts from it.
  `build`'s outputs exclude `.next/dev/**` as well as `.next/cache/**`: Next writes the dev server's own
  cache there, and caching it made each `client#build` entry well over a gigabyte.
- **Machine tools** beyond Bun and Docker: rustup and binaryen's `wasm-opt` for `packages/dsp`; and a TypeSafe key for
  `.claude/jev/` (`TYPESAFE_API_KEY` on macOS, where Claude Code keeps no `~/.claude/.credentials.json`).
  `FFMPEG_PATH` in the server `.env` can name a Homebrew `ffmpeg` in place of `apps/server/deps`.
  Local gates run cross-platform through `bun .claude/scripts/run-gates.ts` (no bash 4+ or `flock` required).
