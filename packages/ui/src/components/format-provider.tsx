"use client";

import {
  defaultFormatters,
  type FormatPrefs,
  type Formatters,
  formattersFor,
  runtimeZone,
} from "@workspace/ui/lib/formatters";
import { useHydrated } from "@workspace/ui/hooks/use-hydrated";
import { createContext, type ReactNode, use, useMemo } from "react";

type Provided = {
  /** The viewer's formatters, read at the browser's own zone and clock. */
  live: Formatters;
  /** The same as the server's HTML was formatted with. */
  sent: Formatters;
};

/** With no provider above it, a component formats at the defaults in this
 *  runtime's zone: what a page rendered ahead of time, with no viewer, reads. */
const DEFAULTS = defaultFormatters();
const FormatContext = createContext<Provided>({
  live: DEFAULTS,
  sent: DEFAULTS,
});

/**
 * Hands the viewer's formatter set to everything below it. `zone` is what
 * the server resolved "auto" to for this request (the zone cookie, else its
 * own zone) and `renderedAt` the moment it counted "2 minutes ago" from. The
 * server's HTML was formatted with both, so hydration reads them too and
 * agrees. On the render after hydration "auto" follows the browser's own zone,
 * which differs only before the zone cookie is first written, and relative
 * times count from the browser's clock.
 */
export function FormatProvider({
  prefs,
  zone,
  renderedAt,
  children,
}: {
  prefs: FormatPrefs;
  zone: string;
  renderedAt: number;
  children: ReactNode;
}) {
  const provided = useMemo<Provided>(() => {
    const sent = formattersFor(prefs, zone);
    return {
      live:
        typeof window === "undefined"
          ? sent
          : formattersFor(prefs, runtimeZone()),
      sent: {
        ...sent,
        relative: (value, now = renderedAt) => sent.relative(value, now),
      },
    };
  }, [prefs, zone, renderedAt]);
  return <FormatContext value={provided}>{children}</FormatContext>;
}

/**
 * The viewer's formatter set. A page hydrates in pieces, so each component
 * that formats waits for its own hydration, not the provider's, before it
 * leaves what the server sent.
 */
export function useFormat(): Formatters {
  const { live, sent } = use(FormatContext);
  return useHydrated() ? live : sent;
}

/** Hands the viewer's formatter set to `children`, for a render function
 *  that is not a component of its own and so cannot call `useFormat()` (a
 *  table cell, a card field). */
export function Formatted({
  children,
}: {
  children: (format: Formatters) => ReactNode;
}) {
  return children(useFormat());
}
