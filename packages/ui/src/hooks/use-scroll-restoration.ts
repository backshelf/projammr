"use client";

import { useLayoutEffect, useSyncExternalStore, type RefObject } from "react";

const STORAGE_KEY = "pj:scroll";
const STAMP = "__pjEntry";
/** How long a restore keeps waiting for streamed content to reach the offset. */
const RETRY_MS = 1000;

type Offsets = Record<string, number>;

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

function readOffsets(): Offsets {
  try {
    return JSON.parse(sessionStorage.getItem(STORAGE_KEY) ?? "{}") as Offsets;
  } catch {
    return {};
  }
}

function writeOffset(key: string, top: number) {
  const offsets = readOffsets();
  offsets[key] = top;
  sessionStorage.setItem(STORAGE_KEY, JSON.stringify(offsets));
}

/**
 * The identity of the history entry the page is standing on. The Navigation
 * API owns one per entry and Next never rewrites it. Where it is missing (iOS
 * before 18.4), the entry is stamped once and the stamp is put back whenever
 * Next's own history writes drop it, with the same value, never a new one:
 * a stamp that changed would orphan the offset saved under the old one.
 */
function entryKey(): string {
  const platform = navigationKey();
  if (platform) return platform;
  const state = (window.history.state ?? {}) as Record<string, unknown>;
  const stamped = state[STAMP];
  if (typeof stamped === "string") return stamped;
  const key = crypto.randomUUID();
  window.history.replaceState({ ...state, [STAMP]: key }, "");
  return key;
}

/**
 * Re-applies `key` if a Next history write has dropped it. Only the fallback
 * path needs this; the Navigation API key survives every write.
 */
function keepStamp(key: string) {
  if (navigationKey()) return;
  const state = (window.history.state ?? {}) as Record<string, unknown>;
  if (state[STAMP] === key) return;
  window.history.replaceState({ ...state, [STAMP]: key }, "");
}

/* ── Pathname observer for persistent layout ScrollRoots ────────────────────
 * Layouts like `/notes/*` keep their `ScrollRoot` mounted across route changes.
 * Observing pathname changes via Navigation API, `popstate`, and history writes
 * lets `useScrollRestoration` reset/restore per route without requiring every
 * scroll container to import Next's router.
 */
const pathnameListeners = new Set<() => void>();
let lastKnownPathname = "";
let detachPathnameObserver: (() => void) | null = null;
let installedPushState: History["pushState"] | null = null;
let installedReplaceState: History["replaceState"] | null = null;
let unwrappedPushState: History["pushState"] | null = null;
let unwrappedReplaceState: History["replaceState"] | null = null;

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

  if (!installedPushState) {
    const origPushState = window.history.pushState;
    unwrappedPushState = origPushState;
    installedPushState = function patchedPushState(
      this: History,
      ...args: Parameters<History["pushState"]>
    ) {
      origPushState.apply(this, args);
      notifyPathnameListeners();
    };
    window.history.pushState = installedPushState;
  }

  if (!installedReplaceState) {
    const origReplaceState = window.history.replaceState;
    unwrappedReplaceState = origReplaceState;
    installedReplaceState = function patchedReplaceState(
      this: History,
      ...args: Parameters<History["replaceState"]>
    ) {
      origReplaceState.apply(this, args);
      notifyPathnameListeners();
    };
    window.history.replaceState = installedReplaceState;
  }

  window.addEventListener("popstate", notifyPathnameListeners);
  nav?.addEventListener?.("currententrychange", notifyPathnameListeners);

  detachPathnameObserver = () => {
    // Only unwrap when nothing (such as Next.js AppRouter) has wrapped history
    // on top of us; otherwise keep our wrapper in the chain so detaching never
    // clobbers the router's patch.
    if (
      installedPushState &&
      window.history.pushState === installedPushState &&
      unwrappedPushState
    ) {
      window.history.pushState = unwrappedPushState;
      installedPushState = null;
      unwrappedPushState = null;
    }
    if (
      installedReplaceState &&
      window.history.replaceState === installedReplaceState &&
      unwrappedReplaceState
    ) {
      window.history.replaceState = unwrappedReplaceState;
      installedReplaceState = null;
      unwrappedReplaceState = null;
    }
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

function useObservedPathname(): string {
  return useSyncExternalStore(
    subscribePathname,
    getPathname,
    getServerPathname
  );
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
 * `routeKey` optionally pins restoration to a caller-supplied route key; when
 * omitted, pathname changes are observed automatically so persistent layout
 * scroll containers (such as `/notes/*`) reset and restore per route.
 *
 * Streamed sections can leave the page shorter than the saved offset on the
 * first write, which the browser clamps. A ResizeObserver on the container's
 * flow-content children re-applies the target as the page grows, until it is
 * reached, the deadline passes, or the reader touches the page — a late
 * section must never move a page someone has started reading.
 */
export function useScrollRestoration(
  ref: RefObject<HTMLElement | null>,
  pane?: string,
  routeKey?: string
) {
  const observedPathname = useObservedPathname();
  const activeKey = routeKey ?? observedPathname;

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;

    el.setAttribute("data-scroll-root", pane ?? "main");

    const entry = entryKey();
    const key = pane ? `${entry}#${pane}` : entry;
    const target = readOffsets()[key] ?? 0;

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
      window.addEventListener(type, cancel, { passive: true, once: true });
    }

    let frame = 0;
    const onScroll = () => {
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        keepStamp(entry);
        writeOffset(key, el.scrollTop);
      });
    };
    el.addEventListener("scroll", onScroll, { passive: true });

    const onPageHide = () => writeOffset(key, el.scrollTop);
    window.addEventListener("pagehide", onPageHide);

    return () => {
      el.removeAttribute("data-scroll-root");
      cancelAnimationFrame(frame);
      el.removeEventListener("scroll", onScroll);
      window.removeEventListener("pagehide", onPageHide);
      for (const type of gestures) window.removeEventListener(type, cancel);
      window.clearTimeout(deadline);
      resizeObserver?.disconnect();
      mutationObserver?.disconnect();
    };
  }, [ref, pane, activeKey]);
}
