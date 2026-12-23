"use client";

import {
  RailStateContext,
  syncInitialRailState,
} from "@/components/layout/rail-state";
import { useEffect, type PropsWithChildren } from "react";

/**
 * Seeds `useRailCollapsed` with the server-read `rail_collapsed` cookie value
 * and migrates any pre-existing `localStorage` preference into the cookie
 * after hydration.
 */
export function RailStateProvider({
  initialCollapsed,
  children,
}: PropsWithChildren<{ initialCollapsed: boolean }>) {
  useEffect(() => {
    syncInitialRailState(initialCollapsed);
  }, [initialCollapsed]);

  return (
    <RailStateContext value={initialCollapsed}>{children}</RailStateContext>
  );
}
