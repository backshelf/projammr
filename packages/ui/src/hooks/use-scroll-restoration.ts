"use client";

import { shallowUrl } from "@workspace/ui/lib/shallow-url";
import {
  useCallback,
  useLayoutEffect,
  useSyncExternalStore,
  type RefObject,
} from "react";

const STORAGE_KEY = "pj:scroll";
/** Maximum number of entry/pane values retained in memory and storage. */
export const SCROLL_CACHE_MAX_ENTRIES = 100;
/** Minimum interval between `sessionStorage` flushes while scrolling. */
const FLUSH_THROTTLE_MS = 250;
/** How long a restore keeps waiting for streamed content, or a list's further
 *  pages, to reach the offset. */
const RETRY_MS = 3000;

type NavigationLike = {
  currentEntry?: { key?: string } | null;
  addEventListener?: (type: string, listener: () => void) => void;
  removeEventListener?: (type: string, listener: () => void) => void;
};

/**
 * The Navigation API's id for the entry the page is standing on, where the
 * platform has the API at all — iOS before 18.4 does not, and the DOM types
 * declare it as always present.
 */
function navigationKey(): string | undefined {
  const navigation = (window as unknown as { navigation?: NavigationLike })
    .navigation;
  return navigation?.currentEntry?.key;
}

/* ── Bounded in-memory offset cache with throttled sessionStorage persistence ─
 * Avoids parsing and re-stringifying the entire `pj:scroll` map on every rAF
 * scroll frame, caps stored entries with LRU eviction, and tolerates storage
 * quota/security errors.
 */
let offsetCache: Map<string, number> | null = null;
let dirty = false;
let flushTimer: ReturnType<typeof setTimeout> | null = null;

function pruneCache(cache: Map<string, number>) {
  while (cache.size > SCROLL_CACHE_MAX_ENTRIES) {
    const oldest = cache.keys().next().value;
    if (oldest === undefined) break;
    cache.delete(oldest);
  }
}

function getCache(): Map<string, number> {
  if (offsetCache !== null) return offsetCache;
  const cache = new Map<string, number>();
  try {
    const raw = sessionStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed: unknown = JSON.parse(raw);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        for (const [key, value] of Object.entries(
          parsed as Record<string, unknown>
        )) {
          if (typeof value === "number" && Number.isFinite(value)) {
            cache.set(key, value);
          }
        }
        pruneCache(cache);
      }
    }
  } catch {
    // Storage unavailable or corrupt JSON — start with an empty map.
  }
  offsetCache = cache;
  return cache;
}

function readOffset(key: string): number {
  const cache = getCache();
  const value = cache.get(key);
  if (value === undefined) return 0;
  // Refresh LRU recency.
  cache.delete(key);
  cache.set(key, value);
  return value;
}

function flushOffsets() {
  if (flushTimer !== null) {
    clearTimeout(flushTimer);
    flushTimer = null;
  }
  if (!dirty || offsetCache === null) return;
  dirty = false;
  try {
    sessionStorage.setItem(
      STORAGE_KEY,
      JSON.stringify(Object.fromEntries(offsetCache))
    );
  } catch {
    // Ignore QuotaExceededError / SecurityError in restricted browsing modes.
  }
}

function writeOffset(key: string, top: number) {
  const cache = getCache();
  cache.delete(key);
  cache.set(key, top);
  pruneCache(cache);
  dirty = true;
  if (flushTimer === null) {
    flushTimer = setTimeout(flushOffsets, FLUSH_THROTTLE_MS);
  }
}

/** Clears the in-memory scroll offset cache and pending flush timer (used in tests). */
export function resetScrollRestorationCache() {
  if (flushTimer !== null) {
    clearTimeout(flushTimer);
    flushTimer = null;
  }
  offsetCache = null;
  dirty = false;
}

let fallbackEntryCounter = 0;

/**
 * Generates a unique history entry key, falling back cleanly when
 * `crypto.randomUUID` is unavailable (non-secure LAN HTTP contexts).
 */
function generateEntryKey(): string {
  if (
    typeof crypto !== "undefined" &&
    typeof crypto.randomUUID === "function"
  ) {
    return crypto.randomUUID();
  }
  if (
    typeof crypto !== "undefined" &&
    typeof crypto.getRandomValues === "function"
  ) {
    const bytes = new Uint8Array(16);
    crypto.getRandomValues(bytes);
    return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  }
  fallbackEntryCounter += 1;
  return `${Date.now().toString(36)}-${fallbackEntryCounter.toString(36)}`;
}

/**
 * The identity of the history entry the page is standing on. The Navigation
 * API owns one per entry and Next never rewrites it. Where it is missing (iOS
 * before 18.4), the entry is stamped once under our namespaced app state and
 * put back whenever Next's own history writes drop it, with the same value,
 * never a new one: a stamp that changed would orphan the offset saved under
 * the old one.
 */
function entryKey(): string {
  const platform = navigationKey();
  if (platform) return platform;
  const stamped = shallowUrl.readState().entry;
  if (stamped) return stamped;
  const key = generateEntryKey();
  shallowUrl.patchState({ entry: key });
  return key;
}

/** What a value about the entry, rather than a pane's offset, is kept under. */
const noteKey = (entry: string, name: string) => `${entry}#${name}`;

/**
 * Keeps a number with the history entry the page is standing on, beside its
 * scroll offsets: what a page needs to be as tall again when it is returned to.
 */
export function rememberForEntry(name: string, value: number): void {
  writeOffset(noteKey(entryKey(), name), value);
}

/** The number last kept with this entry by {@link rememberForEntry}, or 0. */
export function recallForEntry(name: string): number {
  return readOffset(noteKey(entryKey(), name));
}

/** Starts `to` with everything kept for `from` that it has none of itself. */
function carryEntry(from: string, to: string) {
  for (const [key, value] of [...getCache()]) {
    if (key !== from && !key.startsWith(`${from}#`)) continue;
    const next = to + key.slice(from.length);
    if (!getCache().has(next)) writeOffset(next, value);
  }
}

/**
 * Re-applies `key` if a Next history write has dropped it. Only the fallback
 * path needs this; the Navigation API key survives every write.
 */
function keepStamp(key: string) {
  if (navigationKey()) return;
  if (shallowUrl.readState().entry === key) return;
  shallowUrl.patchState({ entry: key });
}

/* ── Passive pathname observer (no history monkey-patching) ─────────────────
 * Listens to `popstate` and the Navigation API's `currententrychange` when a
 * caller omits `routeKey`. Persistent layouts in Next.js (e.g. `NotebookShell`,
 * `ArtProvider`) pass `usePathname()` as `routeKey` directly.
 */
const pathnameListeners = new Set<() => void>();
let lastKnownPathname = "";
let detachPathnameObserver: (() => void) | null = null;

function notifyPathnameListeners() {
  if (pathnameListeners.size === 0) return;
  const current = window.location.pathname;
  if (current === lastKnownPathname) return;
  lastKnownPathname = current;
  for (const listener of pathnameListeners) listener();
}

function attachPathnameObserver() {
  lastKnownPathname = window.location.pathname;
  const nav = (window as unknown as { navigation?: NavigationLike }).navigation;

  window.addEventListener("popstate", notifyPathnameListeners);
  nav?.addEventListener?.("currententrychange", notifyPathnameListeners);

  detachPathnameObserver = () => {
    window.removeEventListener("popstate", notifyPathnameListeners);
    nav?.removeEventListener?.("currententrychange", notifyPathnameListeners);
    detachPathnameObserver = null;
  };
}

function subscribePathname(onChange: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  const wasEmpty = pathnameListeners.size === 0;
  pathnameListeners.add(onChange);
  if (wasEmpty) attachPathnameObserver();
  return () => {
    pathnameListeners.delete(onChange);
    if (pathnameListeners.size === 0) detachPathnameObserver?.();
  };
}

const getPathname = () =>
  typeof window === "undefined" ? "" : window.location.pathname;
const getServerPathname = () => "";

function useObservedPathname(enabled: boolean): string {
  const subscribe = useCallback(
    (onChange: () => void) =>
      enabled ? subscribePathname(onChange) : () => {},
    [enabled]
  );
  return useSyncExternalStore(subscribe, getPathname, getServerPathname);
}

/**
 * Picks the real flow-content children inside a scroll container whose size
 * changes as Suspense sections stream in, skipping decorative fixed/absolute
 * atmosphere layers like `.wash` and `aria-hidden` backdrops.
 */
function contentTargets(container: HTMLElement): Element[] {
  const explicit = Array.from(container.children).filter((child) =>
    child.hasAttribute("data-scroll-content")
  );
  if (explicit.length > 0) return explicit;

  const flowChildren = Array.from(container.children).filter((child) => {
    if (child.getAttribute("aria-hidden") === "true") return false;
    if (child.classList.contains("wash")) return false;
    const position = window.getComputedStyle(child).position;
    return position !== "fixed" && position !== "absolute";
  });

  if (flowChildren.length > 0) return flowChildren;
  return container.firstElementChild ? [container.firstElementChild] : [];
}

/**
 * Saves the container's offset under the current history entry as it scrolls
 * and puts it back when the entry is returned to — a back or forward
 * traverse, or a reload. The write happens in a layout effect, before paint,
 * so the page never shows its top first.
 *
 * `pane` names the container for a page that owns more than one at a time,
 * so the panes keep their own offsets rather than the last one scrolled
 * writing over the rest; a page with a single container needs none.
 *
 * `routeKey` pins restoration to a caller-supplied route key (such as Next's
 * `usePathname()` in persistent layouts); when omitted, `popstate` and the
 * Navigation API's `currententrychange` are observed passively.
 *
 * Streamed sections can leave the page shorter than the saved offset on the
 * first write, which the browser clamps. A ResizeObserver on the container's
 * flow-content children re-applies the target as the page grows, until it is
 * reached, the deadline passes, or the reader touches the page — a late
 * section must never move a page someone has started reading.
 *
 * A page that adds a history entry without leaving (opening a side panel)
 * keeps its container, so the new entry starts from the old one's offsets and
 * scrolling from there on is the new entry's.
 */
export function useScrollRestoration(
  ref: RefObject<HTMLElement | null>,
  pane?: string,
  routeKey?: string
) {
  const observedPathname = useObservedPathname(routeKey === undefined);
  const activeKey = routeKey ?? observedPathname;

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;

    el.setAttribute("data-scroll-root", pane ?? "main");

    const entry = entryKey();
    const path = window.location.pathname;
    const keyOf = (at: string) => (pane ? noteKey(at, pane) : at);
    const target = readOffset(keyOf(entry));

    let settled = target === 0;
    const apply = () => {
      el.scrollTop = target;
      if (el.scrollTop >= target - 1) settled = true;
    };
    apply();

    const observed = new Set<Element>();
    const resizeObserver = settled
      ? null
      : new ResizeObserver(() => {
          if (!settled) apply();
          if (settled) {
            resizeObserver?.disconnect();
            mutationObserver?.disconnect();
          }
        });

    const observeFlowChildren = () => {
      if (!resizeObserver || settled) return;
      for (const child of contentTargets(el)) {
        if (observed.has(child)) continue;
        observed.add(child);
        resizeObserver.observe(child);
      }
    };

    observeFlowChildren();

    const mutationObserver =
      settled || typeof MutationObserver === "undefined"
        ? null
        : new MutationObserver(() => {
            if (settled) return;
            observeFlowChildren();
            apply();
            if (settled) {
              resizeObserver?.disconnect();
              mutationObserver?.disconnect();
            }
          });
    mutationObserver?.observe(el, { childList: true });

    const deadline = window.setTimeout(() => {
      settled = true;
      resizeObserver?.disconnect();
      mutationObserver?.disconnect();
    }, RETRY_MS);

    const cancel = () => {
      settled = true;
      resizeObserver?.disconnect();
      mutationObserver?.disconnect();
    };
    const gestures = ["touchstart", "wheel", "keydown", "pointerdown"] as const;
    for (const type of gestures) {
      window.addEventListener(type, cancel, {
        capture: true,
        passive: true,
        once: true,
      });
    }

    // The entry the container is showing. Without the Navigation API there is
    // no telling a new entry from one whose stamp Next has dropped, so there it
    // stays the one the page arrived on.
    let standing = entry;
    const nav = (window as unknown as { navigation?: NavigationLike })
      .navigation;
    const onEntryChange = () => {
      const next = navigationKey();
      // Another page's entry: this container is on its way out.
      if (!next || next === standing || window.location.pathname !== path) {
        return;
      }
      carryEntry(standing, next);
      standing = next;
    };
    nav?.addEventListener?.("currententrychange", onEntryChange);

    const save = () => {
      onEntryChange();
      writeOffset(keyOf(standing), el.scrollTop);
    };

    let frame = 0;
    const onScroll = () => {
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        keepStamp(entry);
        save();
      });
    };
    el.addEventListener("scroll", onScroll, { passive: true });

    const flushCurrent = () => {
      save();
      flushOffsets();
    };
    const onVisibilityChange = () => {
      if (document.visibilityState === "hidden") flushCurrent();
    };
    window.addEventListener("pagehide", flushCurrent);
    document.addEventListener("visibilitychange", onVisibilityChange);

    return () => {
      el.removeAttribute("data-scroll-root");
      cancelAnimationFrame(frame);
      nav?.removeEventListener?.("currententrychange", onEntryChange);
      el.removeEventListener("scroll", onScroll);
      window.removeEventListener("pagehide", flushCurrent);
      document.removeEventListener("visibilitychange", onVisibilityChange);
      for (const type of gestures) {
        window.removeEventListener(type, cancel, { capture: true });
      }
      window.clearTimeout(deadline);
      resizeObserver?.disconnect();
      mutationObserver?.disconnect();
    };
  }, [ref, pane, activeKey]);
}
