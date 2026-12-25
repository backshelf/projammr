"use client";

import { useHydrated } from "@workspace/ui/hooks/use-hydrated";

/**
 * `value`, or `server` while what reads it is still being hydrated.
 *
 * A page hydrates in pieces, so a provider near the root can have read
 * something in the browser before a piece further down is reached. That piece
 * has to match the markup it was sent with first, and takes the value in the
 * render straight after.
 */
export const useAfterHydration = <T>(value: T, server: T): T =>
  useHydrated() ? value : server;
