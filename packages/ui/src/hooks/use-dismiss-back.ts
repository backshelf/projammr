"use client";

import { useLatestRef } from "@workspace/ui/hooks/use-latest-ref";
import { shallowUrl } from "@workspace/ui/lib/shallow-url";
import { useEffect } from "react";

interface CloseWatcherLike {
  addEventListener(type: "close", listener: () => void): void;
  removeEventListener(type: "close", listener: () => void): void;
  close(): void;
  destroy(): void;
}

type CloseWatcherConstructor = new () => CloseWatcherLike;

type HistoryEntry = {
  id: number;
  pushed: boolean;
  poppedByHistory: boolean;
  pushedHref: string;
  pushedPathname: string;
  onDismiss: () => void;
};

let nextEntryId = 1;
const historyStack: HistoryEntry[] = [];
/** Sentinel ids whose overlay closed programmatically while another entry was on top. */
const closedSentinels = new Set<number>();
/** Number of programmatic `history.back()` calls currently awaiting their `popstate`. */
let pendingPops = 0;
let listening = false;
let closingForLink = false;
let linkResetTimer: number | null = null;
/**
 * Target URL to apply onto the landed history entry after popping a sentinel
 * whose URL changed on programmatic close (e.g. a URL-param drawer clearing
 * `?studio=...`). Without this, popping the sentinel would land on the
 * pre-sentinel entry with stale overlay params, or skipping `history.back()`
 * would leave that entry behind for the next Back press to reopen.
 */
let pendingReplaceUrl: string | null = null;

function getCloseWatcher(): CloseWatcherConstructor | null {
  if (typeof window === "undefined") return null;
  const ctor = (window as unknown as { CloseWatcher?: unknown }).CloseWatcher;
  return typeof ctor === "function" ? (ctor as CloseWatcherConstructor) : null;
}

function readDismissId(state: unknown): number | null {
  const id = shallowUrl.readState(state).dismiss;
  return typeof id === "number" ? id : null;
}

function pushEntrySentinel(entry: HistoryEntry) {
  const prevAppState = shallowUrl.readState();
  entry.pushedHref = window.location.href;
  entry.pushedPathname = window.location.pathname;
  shallowUrl.push(entry.pushedHref, { ...prevAppState, dismiss: entry.id });
  entry.pushed = true;
}

function triggerProgrammaticBack() {
  pendingPops += 1;
  syncListeners();
  window.history.back();
}

function onPopState() {
  const activeId = readDismissId(window.history.state);

  if (pendingPops > 0) {
    pendingPops -= 1;

    // If we landed on an older programmatically closed sentinel (e.g. from a
    // simultaneous nested close), keep draining before settling URL state.
    if (activeId !== null && closedSentinels.has(activeId)) {
      closedSentinels.delete(activeId);
      triggerProgrammaticBack();
      return;
    }

    if (pendingPops === 0) {
      // Apply any closing URL rewrite onto the landed base entry before
      // pushing deferred sentinels for overlays opened during the pop.
      if (pendingReplaceUrl !== null) {
        const replaceUrl = pendingReplaceUrl;
        pendingReplaceUrl = null;
        shallowUrl.replace(replaceUrl);
      }

      for (const entry of historyStack) {
        if (!entry.pushed) {
          pushEntrySentinel(entry);
        }
      }
    }

    syncListeners();
    return;
  }

  while (historyStack.length > 0) {
    const top = historyStack[historyStack.length - 1]!;
    if (top.id === activeId) break;
    historyStack.pop();
    top.poppedByHistory = true;
    top.onDismiss();
  }

  // If user Back landed on a sentinel whose overlay already closed earlier,
  // drain it so Back does not stall on an orphaned entry.
  if (activeId !== null && closedSentinels.has(activeId)) {
    closedSentinels.delete(activeId);
    triggerProgrammaticBack();
    return;
  }

  syncListeners();
}

function onCaptureClick(event: MouseEvent) {
  const target = event.target;
  if (!(target instanceof Element)) return;
  const anchor = target.closest("a[href]");
  if (!anchor) return;
  closingForLink = true;
  if (linkResetTimer !== null) window.clearTimeout(linkResetTimer);
  linkResetTimer = window.setTimeout(() => {
    closingForLink = false;
    linkResetTimer = null;
  }, 0);
}

function syncListeners() {
  if (typeof window === "undefined") return;
  const needed =
    historyStack.length > 0 ||
    closedSentinels.size > 0 ||
    pendingPops > 0 ||
    pendingReplaceUrl !== null;
  if (needed && !listening) {
    window.addEventListener("popstate", onPopState);
    document.addEventListener("click", onCaptureClick, true);
    listening = true;
  } else if (!needed && listening) {
    window.removeEventListener("popstate", onPopState);
    document.removeEventListener("click", onCaptureClick, true);
    listening = false;
  }
}

/**
 * Registers an open overlay on a LIFO hardware/gesture Back dismissal stack.
 *
 * Uses the native `CloseWatcher` API where supported (Android Chrome
 * predictive back), and falls back to pushing a history sentinel via
 * `shallowUrl.push` with a `popstate` handler elsewhere (iOS Safari, Firefox).
 * Programmatic closes pop the sentinel cleanly unless the close was triggered
 * by a link or cross-pathname navigation; if closing changed query/hash params
 * on the same pathname, the sentinel is popped and the closing URL is applied
 * onto the landed entry so Back never reopens the overlay.
 */
export function useDismissBack(
  open: boolean,
  onDismiss: () => void,
  enabled = true
) {
  const onDismissRef = useLatestRef(onDismiss);

  useEffect(() => {
    if (!open || !enabled || typeof window === "undefined") return;

    const CloseWatcherCtor = getCloseWatcher();
    if (CloseWatcherCtor) {
      let watcher: CloseWatcherLike | null = null;
      try {
        watcher = new CloseWatcherCtor();
      } catch {
        watcher = null;
      }

      if (watcher) {
        let dismissed = false;
        const handleClose = () => {
          if (dismissed) return;
          dismissed = true;
          onDismissRef.current();
        };
        watcher.addEventListener("close", handleClose);
        return () => {
          watcher.removeEventListener("close", handleClose);
          if (!dismissed) {
            dismissed = true;
            watcher.destroy();
          }
        };
      }
    }

    const entry: HistoryEntry = {
      id: nextEntryId++,
      pushed: false,
      poppedByHistory: false,
      pushedHref: window.location.href,
      pushedPathname: window.location.pathname,
      onDismiss: () => onDismissRef.current(),
    };

    // If a prior programmatic `history.back()` is still settling, defer
    // pushing this sentinel until `onPopState` lands on the base entry so we
    // never push on top of an unpopped sentinel and orphan it.
    if (pendingPops === 0) {
      pushEntrySentinel(entry);
    }
    historyStack.push(entry);
    syncListeners();

    return () => {
      const idx = historyStack.lastIndexOf(entry);
      if (idx !== -1) historyStack.splice(idx, 1);

      if (!entry.poppedByHistory && entry.pushed) {
        const currentId = readDismissId(window.history.state);
        if (
          closingForLink ||
          window.location.pathname !== entry.pushedPathname
        ) {
          if (currentId === entry.id) {
            shallowUrl.patchState({ dismiss: undefined });
          } else {
            closedSentinels.delete(entry.id);
          }
        } else {
          if (window.location.href !== entry.pushedHref) {
            pendingReplaceUrl =
              window.location.pathname +
              window.location.search +
              window.location.hash;
          }
          if (currentId === entry.id) {
            triggerProgrammaticBack();
            return;
          }
          // Another overlay's sentinel is currently on top (simultaneous nested
          // close or async `history.back()` still settling); record this id so
          // `onPopState` drains it as soon as history reaches it.
          closedSentinels.add(entry.id);
        }
      }
      syncListeners();
    };
  }, [open, enabled, onDismissRef]);
}
