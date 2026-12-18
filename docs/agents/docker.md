# Reference: Docker, Compose & Proxies

_Updated 2026-11-30._ Split from `docs/agents/monorepo.md`. See also `docs/agents/ci.md` for image builds and releases.

## Dockerfile

- `Dockerfile` (root; one build graph, two targets): `base` (`oven/bun:1.4.5-slim`, Debian trixie, pinned by
  digest); `build-dsp` (`rust:1.97.1-slim-trixie`, pinned by digest, the same toolchain the crate's
  `rust-toolchain.toml` names, so `rustup toolchain install` in a layer of its own only adds the wasm32 target,
  clippy and rustfmt; `wasm-opt` from binaryen's `version_116` x86_64 tarball on amd64 and from trixie's `binaryen`
  package (120) on arm64, since binaryen publishes no aarch64 Linux build of 116; Bun copied from `base`; then
  `bun scripts/build.ts` behind cache mounts for the cargo registry and `rust/target`, and `cp -r pkg /pkg`);
  `build-dit` (the same image, `wasm-opt` install and Bun copy; `dit/` is a Cargo workspace, so it copies
  `dit/rust-toolchain.toml`, `dit/Cargo.toml`, `dit/Cargo.lock`, `dit/crates/`, and `dit/packages/wasm/{package.json,scripts/}`, then
  runs `bun scripts/build-wasm.ts` in `dit/packages/wasm` behind cache mounts for the cargo registry and `dit/target`, and `cp -r pkg /pkg`);
  `deps` (every manifest but Projammr Desktop's, `bun install --frozen-lockfile --ignore-scripts` behind a
  BuildKit cache mount; `apps/desktop` and `crates/` are dockerignored and Bun skips the missing workspace) → `build-api`
  (`bun run build` → `dist/server.js`, `dist/db/migrate.js`, `dist/lib/audio-analysis-worker.js`, `dist/lib/dit-worker.js`,
  plus `dist/scripts/{reset-link,make-admin,rotate-notes-key,migrate-storage,ingest-external-images}.js`), `typegen` (runs `scripts/generate-api.ts` with
  throwaway `BETTER_AUTH_SECRET`/`NOTES_MASTER_KEY` values from `openssl rand -base64 32`, generated in that
  `RUN`, so the server's env module loads; `v1.d.ts` is gitignored,
  so the image has to generate it) and `build-web` (copies shared packages in least-to-most-frequently-changed
  order, copies `v1.d.ts` from `typegen` and `/pkg` from `build-dsp`, then runs `bun --bun next build` behind a
  locked per-arch BuildKit cache mount on `/app/apps/client/.next/cache` so Turbopack's filesystem cache and
  `tsconfig.build.json`'s incremental `.tsbuildinfo` persist across rebuilds and stay out of the layer;
  standalone output; no build ARGs, so one image serves any hostname: the API's address is the container's
  `INTERNAL_API_URL` at start-up and the public origin and scheme come from each request). `typegen`, `build-web` and `api` copy only `packages/dsp/package.json` and `src` (keeping the Rust crate out of later stages) plus `/pkg` from `build-dsp` into
  `packages/dsp/pkg` → `prod-deps` (the server's manifests only,
  `bun install --frozen-lockfile --omit=dev --omit=peer`: ~150 MB with no drizzle-kit, TypeScript or next; the
  server's postinstall builds the WordNet index here) → `api` and `web`.
- `api`: `ffmpeg` is the static binary from `mwader/static-ffmpeg:8.1` (pinned by digest; a `static-ffmpeg` stage
  whose `/ffmpeg` alone is copied to `/usr/local/bin/ffmpeg`, so no ffprobe and no shared libraries), and
  `postgresql-client-17` comes from trixie (matching the `db` service's `postgres:17` major
  version — needed on PATH for `applyMigrations`'s own pre-migrate `pg_dump`, see `docs/agents/db.md`);
  `FFMPEG_PATH` resolves on PATH; WORKDIR `/app/apps/server` holds `dist/`,
  `src/db/migrations/`, the prod-deps tree (data packages included — nothing in it may be pruned as "unused"),
  `packages/dsp`'s source at `/app/packages/dsp` plus `build-dsp`'s `/pkg` at `/app/packages/dsp/pkg`,
  `dit/packages/wasm`'s `package.json` and `src` plus `build-dit`'s `/pkg` at `/app/dit/packages/wasm/pkg` (`typegen` copies
  `src` alone: generation imports the server, which imports `@backshelf/dit-wasm/wasm`, but never loads the module),
  `packages/security-headers`' source at `/app/packages/security-headers` and `packages/settings`' at
  `/app/packages/settings` (the bundle
  leaves workspace packages external and all runtime workspaces ship as TypeScript, dsp/dit plus their `pkg/*.wasm`, so
  each runtime workspace is copied into the image; `prod-deps` collects every `/app/packages/*/node_modules` directory
  into `/workspace-deps/packages` with `cp -a`, and `api` copies `/workspace-deps/packages` over `/app/packages` so any
  workspace with third-party dependencies of its own — such as `@workspace/settings` with `zod` — automatically keeps
  its isolated store links), the `static/{assets,images}` skeleton owned by `bun` (no `converted` — nothing reads or writes it), and an empty `backups/` directory (the pre-migrate dump's target).
  `USER bun`, `HEALTHCHECK` on `/api/health` (503 while the database is unreachable), entrypoint
  `apps/server/docker-entrypoint.sh` (migrate, then `exec bun dist/server.js`). `server.ts` handles
  SIGTERM/SIGINT: end open job event streams, stop accepting, drain, end the pool, exit.
- `web`: the traced standalone bundle plus `.next/static` and `public`; `USER bun`, `HOSTNAME=0.0.0.0`;
  `HEALTHCHECK` on `/api/health` through the rewrite, so "healthy" also means it reaches the API;
  `CMD bun server.js`.

## Compose & proxies

- `docker-compose.yml`: `db` (`postgres:17-alpine`, digest-pinned, healthchecked); `api` (the published image
  `ghcr.io/backshelf/projammr-api:${PROJAMMR_VERSION:-latest}`, no `build:` block — `PROJAMMR_VERSION` in `.env`
  pins a release, unset follows `latest`; `init: true` so Docker's tini reaps the ffmpeg children, `depends_on: db` healthy, **not published** — every
  client, including dit's bearer-token requests, reaches it through the `proxy` service's `/api` and
  `/media` routes, the same path the browser's Next rewrite already used — volumes `static-data` and
  `backups-data` (the migrator's pre-migrate dumps, see `docs/agents/db.md`)); `web` (the published image
  `ghcr.io/backshelf/projammr-web:${PROJAMMR_VERSION:-latest}`, `depends_on: api` healthy, not published,
  `INTERNAL_API_URL=http://api:8080` as env,
  `BETTER_AUTH_SECRET` shared with the api); `proxy`
  (`caddy:2.11.4-alpine`, digest-pinned, `depends_on: web` healthy, ports 80, 443 and 443/udp, the root
  `Caddyfile` bind-mounted read-only, volumes `caddy-data` and `caddy-config`); `backup` (profile `backup` only,
  never started by plain `up` — a one-shot `pg_dump` plus a `static-data` tarball into `backups-data`, run by
  hand with `docker compose --profile backup run --rm backup` before a risky operation; it `chown`s `/backups` and
  the written files to `1000:1000` (`bun`) so a fresh volume never blocks `api`'s pre-migrate dumps). `BETTER_AUTH_SECRET`/
  `NOTES_MASTER_KEY` are required (`${VAR:?…}`); `NOTES_MASTER_KEY_PREVIOUS` (only during a key rotation) and
  `SMTP_URL`/`MAIL_FROM`/`MAX_PROJECT_GB`/`MAX_USER_GB`/`DB_POOL_MAX`/`MEDIA_CONCURRENCY`/`SAVE_CONTENT_RETENTION_DAYS`/`JOB_RETRY_DELAY_MS`/
  `LOG_FORMAT`/`LOG_LEVEL`/`MIGRATE_BACKUP` pass through only when `.env` sets them. `TRUSTED_PROXY_HOPS` (default 1) and `TLS_MODE` (default `internal`) are always
  set on `api`, since the server needs a real default in compose regardless of whether `.env` names one
  (`apps/server/src/lib/client-address.ts`, `apps/server/src/middleware/security-headers.ts`).
- `docker-compose.build.yml` (root): the override that builds `api` and `web` from the checkout instead of pulling
  them. It adds only the two `build:` blocks (`context: .`, `target: api` / `web`), so the image names and
  `PROJAMMR_VERSION` tag of the base file still apply to what is built:
  `docker compose -f docker-compose.yml -f docker-compose.build.yml up -d --build`, or
  `COMPOSE_FILE=docker-compose.yml:docker-compose.build.yml` in `.env`. A from-source Tailscale install lists all
  three files.
- `Caddyfile` (root): two sites built from `PUBLIC_HOST`. `https://` uses `tls internal` (Caddy's local CA; the
  global `skip_install_trust` stops it trying to write the container's trust store); `handle /api`, `handle /api/*` and
  `handle_path /media/*` (the latter rewriting to `/static{uri}`, the api's own mount) reverse-proxy straight to
  `api:8080` — with no `request_body` limit of their own, since the api enforces `MAX_UPLOAD_MB` itself
  (`maxRequestBodySize`) and a proxy cap could only refuse first with a bare 413 — so a bearer-token client and a
  cookie-authenticated browser request reach the api by the same route now that it is not published; everything
  else falls through to `web:3000`. `TLS_MODE=acme|internal`, a switch between this block and a real-certificate
  one, is a seam left for a later epic — `tls internal` is still the only mode. `http://` serves the CA root at
  `/ca.crt` from `/data/caddy/pki/authorities/local/root.crt` and 308-redirects everything else to HTTPS. HTTPS
  is what makes a LAN hostname a secure context (AudioWorklet
  for the live loudness meter, clipboard); Better Auth names the session cookie `__Secure-…` from the scheme of
  its base URL and the client reads the same name from the scheme Caddy forwards (`X-Forwarded-Proto`), so every
  derived URL is `https://`
  and the site is HTTPS-only. Caddy keeps the incoming `Host`, so Next's server-action origin check passes.
  `reverse_proxy` appends its own address to `X-Forwarded-For` and ignores anything a caller already put
  there — a browser is never a trusted proxy — which is what makes a caller-claimed address impossible to
  forge through it; `TRUSTED_PROXY_HOPS` counts this one hop and no other: Caddy routes `/api/*`
  and `/media/*` straight to `api:8080`, and the web service forwards the chain unchanged rather than adding
  a hop of its own (`apps/client/CLAUDE.md` / `client.md`). Caddy sets no response headers: the API and the
  web app each send `@workspace/security-headers`' set themselves, so either front door serves them.
  iOS fetches home-screen icons outside Safari and does not honour a user-installed CA root for them, so under
  `tls internal` the installed app shows iOS's monogram tile even though `/apple-icon` opens in Safari; only a
  publicly trusted certificate (a real hostname with ACME, or the Tailscale override) gives the installed app its
  icon.
- `docker-compose.tailscale.yml` (root): the opt-in override that serves the stack from a Tailscale node in place
  of Caddy, layered on with `COMPOSE_FILE=docker-compose.yml:docker-compose.tailscale.yml` in `.env` (with
  `docker-compose.build.yml` between them when building from source). It puts
  `proxy` in a `caddy` profile no plain `up` activates, adds `tailscale` (`tailscale/tailscale`, digest-pinned,
  `depends_on: web` healthy, no ports, volume `tailscale-state`, the root `tailscale-serve.json` bind-mounted
  read-only as `TS_SERVE_CONFIG`, healthcheck on containerboot's `:9002/healthz`) and sets `TLS_MODE: acme` on
  `api`. The node's name is `PUBLIC_HOST`'s first label (`TS_HOSTNAME` derived in the `command`, which refuses a
  `PUBLIC_HOST` that is not `*.ts.net`), so `PUBLIC_HOST` is the node's full MagicDNS name. `TS_AUTHKEY` is read
  only on first login (`TS_AUTH_ONCE`); the state volume keeps it. `tailscale-serve.json` carries the Caddyfile's
  HTTPS routes in Tailscale's serve format (`/api` → `http://api:8080/api`, `/media` → `http://api:8080/static`,
  `/` → `http://web:3000`: serve strips the mount and appends the rest to the target's path) and keeps Funnel off by
  default (`AllowFunnel` set to `false`, opt-in after creating the first admin account). Serve _sets_ `X-Forwarded-For` to the connection's source — the tailnet peer, or the public
  client for Funnel traffic — so `TRUSTED_PROXY_HOPS` stays 1. `apps/web/test/stack.test.ts` holds its handlers
  to `stack.ts`'s `ROUTES`.
- `.dockerignore` keeps out node_modules, build output, `.git`, `.env*`, tests, `apps/server/{deps,static}`,
  `packages/dsp/{pkg,rust/target}`, `dit/{target,packages/wasm/pkg}`, and `target` (the image builds its own), `samples`, `apps/desktop`, `crates`, `apps/web` (the static
  site, hosted on its own; the `web` target is the Next.js client), and the tooling and doc directories.
- A `static-data` volume created by an earlier root-run image is root-owned, so the `bun` user cannot write
  uploads into it. Fix it once:
  `docker compose run --rm --user root --entrypoint chown api -R bun:bun /app/apps/server/static`.
