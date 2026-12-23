"use client";

import {
  railCookie,
  readRailCookieFromDocument,
} from "@/components/layout/rail-cookie";
import { createContext, use, useCallback, useSyncExternalStore } from "react";

const STORAGE_KEY = "projammr.rail.collapsed";
const listeners = new Set<() => void>();

/**
 * Carries the server-read `rail_collapsed` cookie value into client components
 * so `useRailCollapsed` returns the same boolean during SSR and initial
 * hydration. `undefined` when rendered outside `RailStateProvider`.
 */
export const RailStateContext = createContext<boolean | undefined>(undefined);

let memoryState: boolean | null = null;

function readCookieCollapsed(): boolean | null {
  if (typeof document === "undefined") return null;
  try {
    return readRailCookieFromDocument(document.cookie);
  } catch {
    return null;
  }
}

function writeCookieCollapsed(next: boolean): void {
  if (typeof document === "undefined") return;
  try {
    document.cookie = railCookie(next);
  } catch {
    // Cookie storage unavailable (e.g. restricted iframe/private mode)
  }
}

function readStorageCollapsed(): boolean | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw === "1") return true;
    if (raw === "0") return false;
    return null;
  } catch {
    return null;
  }
}

function readCollapsed(initialCollapsed?: boolean): boolean {
  if (typeof window === "undefined") return initialCollapsed ?? false;
  if (memoryState !== null) return memoryState;
  const fromCookie = readCookieCollapsed();
  if (fromCookie !== null) {
    memoryState = fromCookie;
    return memoryState;
  }
  if (initialCollapsed !== undefined) {
    return initialCollapsed;
  }
  return readStorageCollapsed() ?? false;
}

function writeCollapsed(next: boolean) {
  memoryState = next;
  writeCookieCollapsed(next);
  if (typeof window !== "undefined") {
    try {
      window.localStorage.setItem(STORAGE_KEY, next ? "1" : "0");
    } catch {
      // Storage unavailable (e.g. restricted iframe/private mode)
    }
  }
  for (const listener of listeners) listener();
}

/**
 * Reconciles the in-memory store on client mount after hydration: prefers an
 * existing `rail_collapsed` cookie, migrates any legacy `localStorage` value
 * into the cookie when none exists yet, and otherwise seeds from the server's
 * initial value.
 */
export function syncInitialRailState(initialCollapsed: boolean): void {
  if (typeof window === "undefined") return;
  const fromCookie = readCookieCollapsed();
  if (fromCookie !== null) {
    memoryState = fromCookie;
    return;
  }
  const fromStorage = readStorageCollapsed();
  if (fromStorage !== null) {
    writeCollapsed(fromStorage);
    return;
  }
  if (memoryState === null) {
    memoryState = initialCollapsed;
  }
}

/** Clears the module-level cache so tests can exercise cold-start reads. */
export function resetRailState(): void {
  memoryState = null;
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  if (typeof window !== "undefined") {
    const onStorage = (event: StorageEvent) => {
      if (event.key !== STORAGE_KEY) return;
      const next = event.newValue === "1";
      memoryState = next;
      writeCookieCollapsed(next);
      listener();
    };
    window.addEventListener("storage", onStorage);
    return () => {
      listeners.delete(listener);
      window.removeEventListener("storage", onStorage);
    };
  }
  return () => {
    listeners.delete(listener);
  };
}

export function toggleRailCollapsed(): void {
  writeCollapsed(!readCollapsed());
}

export function setRailCollapsed(collapsed: boolean): void {
  writeCollapsed(collapsed);
}

/**
 * Shared persisted desktop collapse state for the entity page's sticky right
 * rail. Reads the server-provided `rail_collapsed` cookie via
 * `RailStateProvider` so SSR and initial hydration agree.
 */
export function useRailCollapsed(): boolean {
  const initialCollapsed = use(RailStateContext);
  const getSnapshot = useCallback(
    () => readCollapsed(initialCollapsed),
    [initialCollapsed]
  );
  const getServerSnapshot = useCallback(
    () => initialCollapsed ?? false,
    [initialCollapsed]
  );
  return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
}
