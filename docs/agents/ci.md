# Reference: CI, Releases & GitHub Actions

_Updated 2026-12-25._ Split from `docs/agents/monorepo.md`. See also `docs/agents/docker.md` and `docs/agents/testing.md`.

## Pull request, master push & release CI (`ci.yml`)

`.github/workflows/ci.yml` runs on every push to `master`, `integration/**` or `claude/**`, every pull request to
`master`, by hand (`workflow_dispatch`), and when `release.yml` calls it on a tag (it declares `workflow_call`; the
caller passes `secrets: inherit` or the `CI_*` secrets arrive empty). The two branch patterns are for work that gathers
several changes before it reaches `master`, so the full gates run here and not on the machine it is written on; a pull
request from such a branch runs twice. `images-edge.yml` listens to `master` alone.
Concurrency uses `ci-${{ github.workflow }}-${{ github.ref }}` with `cancel-in-progress: ${{ github.ref != 'refs/heads/master' }}`
so newer pushes cancel stale runs while pushes to `master` finish. Every run executes all nine jobs, side by side:
`build`, `test` (every workspace suite but the server's, and the Ableton extension's non-SDK typecheck and unit tests),
`server` (the server suite on Postgres 17), `dit` (the live `dit`-to-`server` integration script
`apps/e2e/src/dit-integration.ts` using `dit` installed from `backshelf/dit` at `DIT_TAG` + `dit-projammr` from root
`Cargo.toml`, and the live hub protocol conformance suite `apps/e2e/src/dit-conformance.ts` using `dit-conformance`
from the same tag), `desktop-rust` (`apps/desktop` panel build,
`cargo fmt --manifest-path Cargo.toml --all --check`, `cargo clippy --manifest-path Cargo.toml --workspace --all-targets -- -D warnings`, and `cargo test --manifest-path Cargo.toml --workspace` on Linux), `lint`, `format`,
`typecheck` (including `enums.ts` drift and `knip`), and `audit`. All third-party actions across `.github/workflows/` and
`.github/actions/` are pinned by full 40-character commit SHA with the tag/branch as a trailing comment. The images
are not built there; a Dockerfile or compose change is checked locally with
`docker buildx bake -f docker-compose.yml -f docker-compose.build.yml api web` (the compose files need
`BETTER_AUTH_SECRET` and `NOTES_MASTER_KEY` set to interpolate). All but `audit` share one composite action,
`.github/actions/setup/action.yml` (installs Bun at the `packageManager`-pinned version,
restores the Bun cache, installs Rust 1.97.1 with the wasm32 target, clippy and rustfmt through
`dtolnay/rust-toolchain` pinned to a `master` commit SHA (the `toolchain` input needs the `master` line), restores
`Swatinem/rust-cache`
for the Rust workspaces, `.` (root: `dit-projammr` + `apps/desktop`) and `packages/dsp/rust` (after the toolchain,
because its key includes the rustc version), puts binaryen `version_116`'s `wasm-opt` on `PATH` unless the
`wasm-opt` input is `"false"`, and runs `bun install --frozen-lockfile`).
The workflow adds three root `package.json` scripts: `lint:ci`, `test:ci` and `audit`. Dependabot updates the root and dsp Cargo workspaces monthly (`.github/dependabot.yml`).

`.github/workflows/images-edge.yml` runs via `workflow_run` only after `CI` finishes with `conclusion == 'success'` on
a `master` push (and on `workflow_dispatch`), checking out the exact `head_sha` that passed CI, building `linux/amd64`
`api` and `web` images in parallel on `ubuntu-latest` with the shared `{api,web}-amd64` GHA cache scopes and pushing
`ghcr.io/backshelf/projammr-{api,web}:edge` (plus `:sha-<short>`, with `APP_VERSION=edge-<short>` on `api`). It never
touches `x.y.z`, `x.y`, or `latest` (those stay owned by `release.yml`).

- `lint`: `bun run lint:ci` (root script `turbo lint -- --max-warnings 0`) — the shared config's
  `eslint-plugin-only-warn` downgrades every rule to a warning locally, so this is the only place a lint
  finding fails anything. `@workspace/dsp`'s lint script runs `cargo clippy -- -D warnings` first, so clippy
  findings fail it too. Two more steps run here: `bun run version:check`, which fails when any workspace manifest or Rust
  crate is not at the root `package.json`'s version, and `bun run check:dit-pin`, which verifies every `backshelf/dit` Cargo tag, `@backshelf/dit-wasm` tarball URL, and CI `DIT_TAG` pin matches one release tag and no local `dit/` remains.
- `format`: `bun run format` then `git diff --exit-code`. The gate is that running the real formatter changes
  nothing, rather than a separate `prettier --check` pass: `turbo format` only reaches workspaces that declare
  the script, so a check over a different file set would miss exactly the drift it is there to catch.
- `build`: `bun run build`. Like `test` and `typecheck` it needs `BETTER_AUTH_SECRET` and `NOTES_MASTER_KEY`: turbo runs
  `server#typegen` first, which imports the Hono app, whose env module throws without them.
- `test`: `bun run test:ci` (one package at a time: each already runs `bun test --parallel` across the runner's cores and
  the Rust packages compile, so side by side they starve each other; turbo builds what each needs), then the Ableton
  extension's typecheck and tests (`extensions/ableton/src/`).
- `server`: a `postgres:17` service container, `ffmpeg` installed directly (no PPA), `pkg/dsp.wasm` (the suite loads it
  and runs outside turbo, so nothing else builds it), then the server's `bun run test`, which migrates databases of its
  own (`testing.md`, **Server suite**).
- `dit`: the same service, `ffmpeg` and wasm, the server built (`dist/server.js` is what the scripts start), the `static/{assets,images,analysis}` skeleton (`storeUpload` writes with
  flag `wx` and never creates the directory), `dit` (`dit-cli`) and `dit-conformance` from `backshelf/dit` at `DIT_TAG`
  cached in `target/dit-bins/$DIT_TAG`, then the integration check against a fresh `projammr_dit_e2e` database and the
  conformance suite against a fresh `projammr_dit_conformance` one.
- `desktop-rust`: installs Linux Tauri system libraries on `ubuntu-latest`, runs `bun run typegen` and
  `apps/desktop` `bun run build`, then `cargo fmt --manifest-path Cargo.toml --all --check`,
  `cargo clippy --manifest-path Cargo.toml --workspace --all-targets -- -D warnings`, and
  `cargo test --manifest-path Cargo.toml --workspace` (covering both `dit-projammr` and `projammr-desktop`).
- `typecheck`: `bun run typecheck`, then a drift check (`git diff --exit-code packages/api/src/enums.ts`) against
  the enums typegen just regenerated, then `bun run knip`, which sits here rather than in `lint` because it
  resolves imports of the gitignored `v1.d.ts` that step writes. Needs `BETTER_AUTH_SECRET`/`NOTES_MASTER_KEY`.
- `audit`: `bun run audit` (root script `bun audit --audit-level=high --ignore GHSA-vfj7-8cjw-p6xm --ignore GHSA-42h4-gpjh-8xhf --ignore GHSA-67qx-9g9r-35qr`). An ignore is
  an advisory with no compatible fixed release: `braces` 3.0.3 (stack exhaustion on deeply nested patterns), the last
  release ever published, reached only through dev tooling (`micromatch` under `fast-glob` under
  `@next/eslint-plugin-next` and the shadcn CLI); and `domutils` 3.2.2 (`removeSubsets()` CPU exhaustion and `getFeed()`
  media multiplication, fixed only in `domutils` 4.1.0+), reached only at build time through `apps/web`
  (`astro` → `svgo` → `css-select` 6). Drop each flag once a compatible fix ships.

## Upgrade, Dependabot & secrets

`.github/workflows/upgrade.yml` is a separate workflow with one job, `upgrade`, run on `workflow_dispatch` only:
start it by hand before a release that carries a migration. It proves the last release's data still
migrates: a step finds the newest dump in `apps/server/src/db/baselines/` and every later step is conditional on
its output, so with no dump committed the job prints that no baseline exists and passes; committing the first dump at
the 1.0 tag is what turns it on. With one it restores the dump into a `postgres:17` service through `docker cp` and
the container's own `pg_restore` (the runner's is 16 and refuses a dump written by 17), runs `bun run migrate` with
`MIGRATE_BACKUP=0`, builds `@workspace/dsp`, and runs `bun run test:smoke` in `apps/server`: eight files from the
parallel half of the server suite (auth, `/me`, projects, collections, tracks, track audios, comments, sessions) that
sign up and read and write the core entities over HTTP. Same secrets and `ffmpeg`/`static/` setup as `server`.

Three secrets, generated once and never written to the repo: `CI_DB_PASSWORD`, `CI_BETTER_AUTH_SECRET`,
`CI_NOTES_MASTER_KEY`. Each is set in both the Actions and the Dependabot secret stores, since a
Dependabot-triggered run reads the Dependabot store.

Four more secrets belong to the release, in the Actions store only: `DIT_SIGNING_P12` (base64 of the p12 of the
self-signed code-signing identity `app.projammr.dit`) and `DIT_SIGNING_P12_PASSWORD`, and `TAURI_SIGNING_PRIVATE_KEY`
and `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` (the minisign key whose public half is in `tauri.release.conf.json`). The
repository variable `PUBLIC_REPO` is `true` once the repository is public, which turns the attestations on. On the
maintainer's Mac the originals are in `~/.projammr-secrets/dit-signing/` (certificate, key, p12 and its password) and
`~/.projammr-secrets/dit-updater/` (the update key and its password, public half beside it). **Losing the update key
ends updates for every installed dit app**: the public half is baked into each install. Back both folders up outside
GitHub.

`.github/dependabot.yml` watches the root `bun` ecosystem (covers every workspace through the one
`bun.lock`), `cargo` for `/` and `/packages/dsp/rust`, `docker` and
`docker-compose` at `/`, and `github-actions`, all monthly.
Minor/patch `bun` and `cargo` bumps group into one PR; every action update groups into one PR; major `bun` bumps
open individually. `tauri*` and `@tauri-apps/*` ignore minor and major updates in both ecosystems: the crate and
the npm packages must share a minor or `tauri build` refuses, so they are bumped by hand, together.

## Packaging, release & Pages

`.github/workflows/desktop-package.yml` builds Projammr Desktop across a three-platform matrix (`darwin-aarch64` on
`macos-15`/`macos-latest`, `windows-x86_64` on `windows-latest`, and `linux-x86_64` on `ubuntu-22.04`) on
`workflow_dispatch` and when `release.yml` calls it (`workflow_call`), never for a pull request; both take a `release`
input, default false. It installs Linux Tauri system libraries on Ubuntu, calls the setup action with
`wasm-opt: "false"` (the input, default `"true"`, gates only the x86_64 Linux binaryen download, so the Rust toolchain
and the root Cargo workspace cache stay), generates throwaway secrets and runs `bun run typegen`, then in
`apps/desktop`: `bun run build`, `cargo fmt --manifest-path Cargo.toml --all --check`, `bun run lint:rust` (clippy `-D warnings`), `cargo test --manifest-path Cargo.toml --workspace`, and
`tauri build --bundles <matrix.bundles>` (`app,dmg` on macOS, `nsis` on Windows, `appimage,deb` on Linux). On macOS it
asserts `Contents/MacOS/projammr-desktop`, `LSUIElement`, and `CFBundleURLTypes` (`projammr` scheme) in `Info.plist`; on Windows
it asserts the NSIS `*-setup.exe`; on Linux it asserts both `.AppImage` and `.deb`. Non-release runs upload
`dit-package-<target>`. With `release: true`, macOS runs on pinned `macos-15` and imports `DIT_SIGNING_P12` into a
temporary keychain (`security import -f pkcs12`, `set-key-partition-list`, deleted under `always()`), and all three
targets run `tauri build --bundles <matrix.bundles> -c src-tauri/tauri.release.conf.json` with
`TAURI_SIGNING_PRIVATE_KEY(_PASSWORD)` (plus `APPLE_SIGNING_IDENTITY=app.projammr.dit` on macOS) to produce signed
updater bundles (`.app.tar.gz`, `-setup.exe`, `.AppImage` and their `.sig` files). macOS asserts
`Authority=app.projammr.dit` on the app and `Contents/MacOS/dit` with `codesign --verify --strict --deep`; each target
renames its release assets to unversioned names (`dit-macos-arm64.{dmg,app.tar.gz,app.tar.gz.sig}`,
`dit-windows-x64-setup.{exe,exe.sig}`, `dit-linux-x64.{AppImage,AppImage.sig,deb}`) and uploads
`dit-release-<target>`. No macOS notarisation: there is no Apple credential.

`.github/workflows/release.yml` runs on a pushed `v*` tag, in one run, with `concurrency: release-<ref>` and no
cancelling. `verify` runs `packages/release/src/verify-tag.ts` (the tag is `v<root version>`, the changelog has a
non-empty `## [version] - date` section; the section is the release body and the update feed's notes; `-rc.N` is a
pre-release); it then calls `ci.yml`. After it passes, `images-arch` builds `api` and `web` natively on
`ubuntu-latest` (`linux/amd64`) and `ubuntu-24.04-arm` (`linux/arm64`) — no QEMU emulation — with
`docker/build-push-action`, pushing each single-arch image by digest (`push-by-digest=true,name-canonical=true,push=true`)
to `ghcr.io/backshelf/projammr-{api,web}` under per-arch GHA cache scopes (`{api,web}-{amd64,arm64}`), with buildx
provenance (`mode=max`), an SBOM, `APP_VERSION` on the api target (what `/api/health` reports), and the revision, date
and version labels, uploading each digest as `digest-{api,web}-{amd64,arm64}`. `images` downloads both arch digests for
each image, merges them into the multi-arch `x.y.z` manifest list with `docker buildx imagetools create`, inspects the
merged manifest digest, and attests it when `PUBLIC_REPO` is `true`; `app` runs in parallel with the image jobs and
calls `desktop-package.yml` with `release: true`. `smoke` pulls the pushed images through `apps/e2e/src/stack.ts up`
(no `--build`) and runs `apps/e2e/src/smoke.ts` with `E2E_EXPECT_VERSION`, which asserts `/api/health` reports the
tag's version; in parallel, `e2e` installs Playwright's Chromium and WebKit browsers, brings up a fresh stack from the
same pushed images, and runs `bun run --cwd apps/e2e test:e2e` (the full Playwright + axe suite, uploading reports and
traces on failure). `.github/workflows/e2e.yml` also exposes both `smoke` and Playwright + axe on `workflow_dispatch`
(building from the checkout when `version` is empty, or pulling a GHCR tag), and prints each failed test's page as text
(`error-context.md`) into the log. `draft` downloads the app assets, writes `latest.json` (version, notes, `pub_date`, and a
`darwin-aarch64`, `windows-x86_64`, and `linux-x86_64` entry with each `.sig` text and asset URL) and `SHA256SUMS`,
and creates the GitHub release as a draft (a rerun uploads over an existing release). `publish` runs last, after
`smoke`, `e2e`, and `draft`: for a stable version it moves
`x.y` and `latest` onto the `x.y.z` images (`docker buildx imagetools create`), then un-drafts the release (`--latest`,
or `--prerelease` for an `-rc`, which keeps its images at `x.y.z-rc.N` alone). A failing job leaves a draft and no
`latest`. With the repository variable `PUBLIC_REPO` set to `true`, `actions/attest-build-provenance` attests both
merged images and the three app assets; it needs a public repository on this plan. The updater feed
(`releases/latest/download/latest.json`), the dmg link and anonymous GHCR pulls (a one-off package visibility change in
the GHCR settings after the first push) also need the repository public, so the first tag is cut after that.

`.github/workflows/pages.yml` builds and deploys the static Astro + Starlight site (`apps/web`) to GitHub Pages
(`https://backshelf.github.io/projammr`). It triggers on `push` to `master` when `apps/web/**`,
`packages/ui/{package.json,src/**}`, `packages/session-diff/{package.json,src/**}`, `.env.example`,
`docker-compose.yml`, `docker-compose.tailscale.yml`, `tailscale-serve.json`, `Caddyfile`, `Dockerfile`,
`package.json`, `bun.lock`, `.github/workflows/pages.yml`, or `.github/workflows/release.yml` change, plus
`workflow_dispatch`, with `concurrency: pages` (`cancel-in-progress: false`) and `permissions: contents: read, pages: write,
id-token: write`. `build` installs dependencies with Bun (reusing `~/.bun/install/cache`), configures Pages
(`actions/configure-pages`), runs `bun run --cwd apps/web build` and `bun run --cwd apps/web test` (no server, DB,
secrets or Rust toolchain needed), and uploads `apps/web/dist` with `actions/upload-pages-artifact`; `deploy` publishes
the artifact to the `github-pages` environment with `actions/deploy-pages`.

Status checks are advisory: branch protection is unavailable on the plan, so a red check does not block a
merge.
