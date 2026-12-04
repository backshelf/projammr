"use client";

import { useLatestRef } from "@workspace/ui/hooks/use-latest-ref";
import { useEffect } from "react";

const DISMISS_KEY = "__pjDismiss";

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

function getCloseWatcher(): CloseWatcherConstructor | null {
  if (typeof window === "undefined") return null;
  const ctor = (window as unknown as { CloseWatcher?: unknown }).CloseWatcher;
  return typeof ctor === "function" ? (ctor as CloseWatcherConstructor) : null;
}

function readDismissId(state: unknown): number | null {
  if (!state || typeof state !== "object") return null;
  const value = (state as Record<string, unknown>)[DISMISS_KEY];
  return typeof value === "number" ? value : null;
}

function currentStateObject(): Record<string, unknown> {
  const state = window.history.state;
  return state && typeof state === "object"
    ? (state as Record<string, unknown>)
    : {};
}

function stripDismissKey(
  state: Record<string, unknown>
): Record<string, unknown> {
  const next = { ...state };
  delete next[DISMISS_KEY];
  return next;
}

function onPopState() {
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
  if (historyStack.length > 0 && !listening) {
    window.addEventListener("popstate", onPopState);
    document.addEventListener("click", onCaptureClick, true);
    listening = true;
  } else if (historyStack.length === 0 && listening) {
    window.removeEventListener("popstate", onPopState);
    document.removeEventListener("click", onCaptureClick, true);
    listening = false;
  }
}

/**
 * Registers an open overlay on a LIFO hardware/gesture Back dismissal stack.
 *
 * Uses the native `CloseWatcher` API where supported (Android Chrome
 * predictive back), and falls back to pushing a state-preserving history
 * sentinel (`window.history.pushState`) with a `popstate` handler elsewhere
 * (iOS Safari, Firefox). Programmatic closes pop the sentinel cleanly unless
 * the close was triggered by a link navigation inside the overlay.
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

    const prevState = currentStateObject();
    const pushedHref = window.location.href;
    window.history.pushState(
      { ...prevState, [DISMISS_KEY]: entry.id },
      "",
      pushedHref
    );
    historyStack.push(entry);
    syncListeners();

    return () => {
      const idx = historyStack.lastIndexOf(entry);
      if (idx !== -1) historyStack.splice(idx, 1);
      syncListeners();

      if (entry.poppedByHistory) return;
      if (readDismissId(window.history.state) !== entry.id) return;

      if (closingForLink || window.location.href !== pushedHref) {
        window.history.replaceState(
          stripDismissKey(currentStateObject()),
          "",
          window.location.href
        );
      } else {
        window.history.back();
      }
    };
  }, [open, enabled, onDismissRef]);
}
