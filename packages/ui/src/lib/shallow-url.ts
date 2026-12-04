/**
 * Shallow browser history helpers that stay within Next.js's documented
 * `window.history.pushState` / `replaceState` contract.
 *
 * Next.js patches `history.pushState` and `history.replaceState` to sync
 * `usePathname()` and `useSearchParams()` and to re-attach its own internal
 * history metadata whenever callers pass `null` or a plain app-owned state
 * object. Spreading raw `window.history.state` copies Next's private keys back
 * into the call, which causes Next to treat the write as an internal router
 * write and skip URL synchronisation.
 *
 * All app-owned history state lives under a single namespace key (`__pj`) so
 * callers never inspect or copy framework-private keys.
 */

const APP_STATE_KEY = "__pj";

export type AppHistoryState = {
  /** Scroll restoration entry id when the Navigation API is unavailable. */
  entry?: string;
  /** LIFO dismiss-back sentinel id when `CloseWatcher` is unavailable. */
  dismiss?: number;
};

export type AppHistoryPatch = {
  [K in keyof AppHistoryState]?: AppHistoryState[K] | undefined;
};

type NamespacedHistoryState = {
  [APP_STATE_KEY]: AppHistoryState;
};

function readAppState(state: unknown): AppHistoryState {
  if (!state || typeof state !== "object") return {};
  const bucket = (state as Record<string, unknown>)[APP_STATE_KEY];
  if (!bucket || typeof bucket !== "object") return {};
  const raw = bucket as Record<string, unknown>;
  const out: AppHistoryState = {};
  if (typeof raw.entry === "string") out.entry = raw.entry;
  if (typeof raw.dismiss === "number") out.dismiss = raw.dismiss;
  return out;
}

function buildState(
  base: AppHistoryState,
  patch?: AppHistoryPatch
): NamespacedHistoryState | null {
  const merged: AppHistoryState = { ...base };
  if (patch) {
    if ("entry" in patch) {
      if (patch.entry === undefined) delete merged.entry;
      else merged.entry = patch.entry;
    }
    if ("dismiss" in patch) {
      if (patch.dismiss === undefined) delete merged.dismiss;
      else merged.dismiss = patch.dismiss;
    }
  }
  return Object.keys(merged).length > 0 ? { [APP_STATE_KEY]: merged } : null;
}

export const shallowUrl = {
  /** Reads the app-owned state from a history state object (defaulting to `window.history.state`). */
  readState(state?: unknown): AppHistoryState {
    if (arguments.length > 0) return readAppState(state);
    if (typeof window === "undefined") return {};
    return readAppState(window.history.state);
  },

  /**
   * Replaces the current URL in place while preserving existing app-owned
   * state (merged with `appState`, where `undefined` clears a key).
   */
  replace(url: string, appState?: AppHistoryPatch): void {
    if (typeof window === "undefined") return;
    const nextState = buildState(readAppState(window.history.state), appState);
    window.history.replaceState(nextState, "", url);
  },

  /**
   * Pushes a new history entry for `url` with optional app-owned state.
   * Does not copy the previous entry's app state unless explicitly provided.
   */
  push(url: string, appState?: AppHistoryPatch): void {
    if (typeof window === "undefined") return;
    const nextState = buildState({}, appState);
    window.history.pushState(nextState, "", url);
  },

  /**
   * Updates app-owned state on the current history entry without changing the
   * URL (calls the two-argument form of `history.replaceState`).
   */
  patchState(appState: AppHistoryPatch): void {
    if (typeof window === "undefined") return;
    const nextState = buildState(readAppState(window.history.state), appState);
    window.history.replaceState(nextState, "");
  },
};
