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
  poppedByHistory: boolean;
  onDismiss: () => void;
};

let nextEntryId = 1;
const historyStack: HistoryEntry[] = [];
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

function onPopState() {
  const replaceUrl = pendingReplaceUrl;
  if (replaceUrl !== null) {
    pendingReplaceUrl = null;
    shallowUrl.replace(replaceUrl);
  }
  const activeId = readDismissId(window.history.state);
  while (historyStack.length > 0) {
    const top = historyStack[historyStack.length - 1]!;
    if (top.id === activeId) break;
    historyStack.pop();
    top.poppedByHistory = true;
    top.onDismiss();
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
  const needed = historyStack.length > 0 || pendingReplaceUrl !== null;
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
      poppedByHistory: false,
      onDismiss: () => onDismissRef.current(),
    };

    pendingReplaceUrl = null;
    const prevAppState = shallowUrl.readState();
    const pushedHref = window.location.href;
    const pushedPathname = window.location.pathname;
    shallowUrl.push(pushedHref, { ...prevAppState, dismiss: entry.id });
    historyStack.push(entry);
    syncListeners();

    return () => {
      const idx = historyStack.lastIndexOf(entry);
      if (idx !== -1) historyStack.splice(idx, 1);

      if (
        !entry.poppedByHistory &&
        readDismissId(window.history.state) === entry.id
      ) {
        if (closingForLink || window.location.pathname !== pushedPathname) {
          shallowUrl.patchState({ dismiss: undefined });
        } else if (window.location.href !== pushedHref) {
          pendingReplaceUrl =
            window.location.pathname +
            window.location.search +
            window.location.hash;
          syncListeners();
          window.history.back();
          return;
        } else {
          window.history.back();
        }
      }
      syncListeners();
    };
  }, [open, enabled, onDismissRef]);
}
