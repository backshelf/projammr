"use client";

import { useSyncExternalStore } from "react";

const STORAGE_KEY = "projammr.rail.collapsed";
const listeners = new Set<() => void>();

let memoryState: boolean | null = null;

function readCollapsed(): boolean {
  if (typeof window === "undefined") return false;
  if (memoryState !== null) return memoryState;
  try {
    memoryState = window.localStorage.getItem(STORAGE_KEY) === "1";
  } catch {
    memoryState = false;
  }
  return memoryState;
}

function writeCollapsed(next: boolean) {
  memoryState = next;
  if (typeof window !== "undefined") {
    try {
      window.localStorage.setItem(STORAGE_KEY, next ? "1" : "0");
    } catch {
      // Storage unavailable (e.g. restricted iframe/private mode)
    }
  }
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  if (typeof window !== "undefined") {
    const onStorage = (event: StorageEvent) => {
      if (event.key !== STORAGE_KEY) return;
      memoryState = event.newValue === "1";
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
 * rail. SSR snapshot is always `false` (open) to avoid hydration mismatch.
 */
export function useRailCollapsed(): boolean {
  return useSyncExternalStore(subscribe, readCollapsed, () => false);
}
