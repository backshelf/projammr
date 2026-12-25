"use client";

import * as React from "react";

/**
 * The width below which the app is a phone. The `phone:` variant in the ui
 * globals is the CSS side of the same line, and both sit on Tailwind's `md`
 * floor so a layout never reads as half phone, half desktop.
 */
export const MOBILE_BREAKPOINT = 768;

/** Coarse initial layout tier resolved from request headers on the server. */
export type ViewportTier = "mobile" | "desktop";

const MOBILE_QUERY = `(width < ${MOBILE_BREAKPOINT}px)`;

const ViewportTierContext = React.createContext<ViewportTier>("desktop");

/**
 * Seeds the server-resolved initial viewport tier for `useIsMobile` during SSR
 * and the initial hydration pass. After hydration commits, `window.matchMedia`
 * takes over so live viewport width always wins without hydration mismatches.
 */
export function ViewportProvider({
  initialTier,
  children,
}: {
  initialTier: ViewportTier;
  children: React.ReactNode;
}): React.ReactNode {
  return React.createElement(
    ViewportTierContext,
    { value: initialTier },
    children
  );
}

const subscribe = (onChange: () => void): (() => void) => {
  const mql = window.matchMedia(MOBILE_QUERY);
  mql.addEventListener("change", onChange);
  return () => mql.removeEventListener("change", onChange);
};

const getClientSnapshot = (): boolean =>
  window.matchMedia(MOBILE_QUERY).matches ||
  window.innerWidth < MOBILE_BREAKPOINT;

export function useIsMobile(): boolean {
  const initialTier = React.use(ViewportTierContext);
  return React.useSyncExternalStore(
    subscribe,
    getClientSnapshot,
    () => initialTier === "mobile"
  );
}
