"use client";

import * as React from "react";

/** The width below which the app is a phone, whatever the device. */
export const MOBILE_BREAKPOINT = 768;

/** Coarse initial layout tier resolved from request headers on the server. */
export type ViewportTier = "mobile" | "desktop";

/**
 * The phone tier: a narrow window, or a touchscreen on its side with too little
 * height for the sidebar layout. The width limit on the second keeps a small
 * Android tablet out of it while its keyboard is open, which shortens the
 * viewport. The `phone` variant in foundation.css is the CSS side of the same
 * question, and `md` its complement.
 */
export const MOBILE_QUERY = `(width < ${MOBILE_BREAKPOINT}px) or ((orientation: landscape) and (height < 31.25rem) and (width < 960px) and (pointer: coarse))`;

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
