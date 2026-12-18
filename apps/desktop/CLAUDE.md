# apps/desktop

Projammr Desktop: a Tauri 2 shell (`src-tauri/`, Rust, member of the root `Cargo.toml` workspace) around a Vite + React panel (`src/`). The shell runs
`dit-daemon` with `dit-projammr` hooks, serves the `dit` CLI over the local socket, and owns the menu bar item and panel window. Full reference:
`docs/agents/dit.md`, "The app". Read it before editing.

## Commands

```bash
bun run dev          # tauri dev with the dev identifier (below); Vite starts through beforeDevCommand. macOS only
bun run dev:web      # Vite alone on :1420, in a browser: every invoke fails, there is no app behind it
bun run build        # vite build, then typecheck. Never `tauri build`
bun run test         # bun test --parallel; the bridge is mocked with @tauri-apps/api/mocks
bun run lint         # eslint over src/
bun run lint:rust    # cargo clippy -D warnings over src-tauri. macOS only; turbo's `lint` does not run it
bun run package      # tauri build --bundles app,dmg. macOS only; no updater, no signing key needed
# a release also passes `-c src-tauri/tauri.release.conf.json` and TAURI_SIGNING_PRIVATE_KEY(_PASSWORD)
cargo test --manifest-path src-tauri/Cargo.toml   # macOS only
```

## Layout

- `src/ipc.ts` — the panel/app contract: `Snapshot`, `Commands`, `STATE_EVENT`. Hand-written; the Rust twin is
  `src-tauri/src/snapshot.rs`. Change both and `fixtures/snapshot.json` together.
- `src/bridge.ts` — typed `call`, `onState`, `onFocus`, `pickFolders` and `mediaUrl` (`convertFileSrc`, for audio the
  app has allowed) over `invoke`, `listen`, the dialog plugin and the asset protocol.
  `src/store.ts` and `use-snapshot.ts` — the one snapshot store. Outside tests, nothing else in `src/` imports
  `@tauri-apps/*`.
- `src/panel.tsx` — the panel: the snapshot, `screenOf(snapshot, nav)` (`screen.ts`, pure) choosing the one screen,
  the keys (`keymap.ts`, `createKeymap`), focus on show (`focus-target.ts`) and the window's height
  (`use-panel-height.ts`). Navigation (`Nav`: home, repos, settings) is the panel's own state, never the app's.
- `src/screens/` — one file per screen (sign-in, machine-name, repos, adopt, adopting, set, restore, merge-conflict, settings); `src/set/` — the
  set screen's parts (masthead, skyline readout and its model, commit box with `suggestion.ts` — drafts live in Rust's
  `Reducer.drafts` / `Snapshot.draft`, saves, last commit, track proposal, status lines); `src/renders/` — the render band under the saves (`render-list.tsx`, a
  listbox that owns `↑/↓`, `Y`, `N`, `Space`), one `render-card.tsx` for every card state, the "Not this set" picker, the
  player (`preview-player.ts`, ported from the retired scanner) and `render-model.ts`, its
  pure copy and facts; `src/commit-shortcut.ts` — how the commit box takes `⌘↩`;
  `src/settings/` — per-tab sections (`general-tab.tsx`, `bounces-tab.tsx`, `live-tab.tsx`, `ai-tab.tsx`, `use-setting.ts`),
  setting rows, the shortcut recorder, the folder list and the list of remembered decisions;
  `src/accelerator.ts` — the recorder's press to the accelerator string the app registers.
- `src/update-offer.tsx` — the menu's "Update to <version>" and "Updating…" (`UpdateItem`), reading `Snapshot.update`
  through `UpdateProvider`, which the panel wraps the screen in.
- `src/backfill/` — the backfill window (`backfill.html` loads `main.tsx`): `window.tsx` shows the step the view names
  (`find`, `check`, `run`, `done`) in one `frame.tsx`; `folder-list.tsx` is the folder listbox, `picker.tsx` the
  combobox, `keys.ts` the window's keys, `model.ts` its pure copy. It reads `BackfillView` from `src/backfill-ipc.ts`
  (`dit://backfill`, `fixtures/backfill.json`) through `backfill/store.ts`; design in `DESIGN.md`, `### The backfill
window (dit)`.
- `src-tauri/` — member of the root Cargo workspace (`Cargo.toml`, alongside `crates/dit-projammr`, depending on `backshelf/dit` crates pinned by tag). State reduction lives under `src/reducer/` (`mod.rs`, `renders.rs`, `adopt.rs`,
  `push.rs`), window management under `src/panel/` (`mod.rs`, `macos.rs`, `desktop.rs`), and `src/update/` is the updater
  (its feed and public key are in `tauri.release.conf.json` only).

## Rules

- **Linux CI never compiles Tauri during Bun tasks.** `build`, `typecheck`, `lint` and `test` run on ubuntu through turbo and must
  not need webkit or a Rust toolchain; anything that does goes in `dev`, `package` or `lint:rust`, and the `desktop-rust` job in `ci.yml` / `.github/workflows/desktop-package.yml` runs it. Pure logic belongs in a `dit-*` crate.
- **The Rust side owns state.** The panel derives its screen from `Snapshot` and asks through `call`; it holds no
  token and reads no path.
- Design: the panel's register is in `DESIGN.md` (`### The panel (dit)` under Layout, `### Panel (dit)` under
  Components). The `design` rule loads for `src/**/*.{tsx,css}`; read the section before a visual change.
- `@tauri-apps/*` npm packages and the `tauri*` crates move together by hand, one minor at a time (Dependabot
  ignores both); `tauri build` refuses a minor mismatch.

## Updates, dev identifier, OS dev loop, and signing

- `tauri-plugin-updater` registers only when `tauri.release.conf.json` supplies `plugins.updater`; local dev and
  `bun run package` need no signing key.
- `tauri dev` runs under `com.projammr.desktop.dev` (`tauri.dev.conf.json`, separate config/socket, no autostart,
  separate `dit.dev` Keychain service).
- Deep links (`projammr://`), notification actions, autostart, Screen Recording grants, CLI install, and local
  signing all require a bundled `/Applications/Projammr Desktop.app` — see `docs/agents/dit.md` ("The app").

## Gotchas

- `src/app.css` names `@source` explicitly: Tailwind v4 infers its sources from the process cwd, which is
  `apps/desktop` under Vite but the repo root under `turbo`, so an unnamed scan would miss or overreach.
- `@workspace/ui` is a devDependency but Vite bundles it into the panel, so it ships.
- `vite.config.ts` uses `strictPort` on 1420 because `tauri.conf.json`'s `devUrl` names it; a busy port must fail.
- `bunfig.toml` preloads `@workspace/test`'s happy-dom setup. `mockIPC` never drops a listener on `unlisten`, so a test
  that emits after stopping sees Tauri log a missing-callback line; the handler is still not called.
- A component test ends with `teardown` from `src/test-support.tsx`, not `cleanup` and `clearMocks` alone: listeners
  stop asynchronously, and mocks cleared before they do leave Tauri's event plumbing gone. `mockApp` answers
  `get_snapshot`, records every other command and lets a test throw to refuse one; `renderScreen` renders one screen
  with the providers the panel gives it.
- Every `Input` in the panel is `PanelInput`: below the phone tier the field steps up to the lead size, and the panel
  is always below it.
- The panel's content is at least `min-h-56` tall so a menu or the project picker opens inside the window, which is
  sized to the content and cannot draw a popup outside itself.
- The set screen's `SetMasthead` pulls itself to the panel's edges with `-mx-4` (and `-mt-4` only when no notices or
  reported errors sit above it), which assumes the panel's `p-4`.
- `⌘↩` is claimed, not listened for: the panel's one keymap treats a matched key as handled, so the commit box claims
  it through `commit-shortcut.ts` and the panel runs the claim. `Chrome` in tests installs the same keymap.
- The commit draft lives in Rust (`Reducer.drafts` / `Snapshot.draft`, updated via `set_draft`), not in `localStorage`,
  so external CLI commits clear any stale draft.
- `eslint`'s design-token rule bans `motion-reduce:` in components; the skyline readout's reduced-motion rule is in
  `app.css` on `data-reduced-motion`, which the component sets from `useReducedMotion`.
