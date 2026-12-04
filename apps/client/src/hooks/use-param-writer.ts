"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useCallback, useTransition } from "react";

type ParamWriterOptions = {
  /**
   * Update the URL via `window.history.replaceState` instead of
   * `router.replace`. Next.js syncs `useSearchParams()` immediately without
   * triggering a server RSC re-render — use this when only client components
   * read the parameters being written.
   */
  shallow?: boolean;
};

/**
 * Clones app-owned keys from `window.history.state` while omitting Next.js's
 * internal router sentinels (`__NA`, `_N`, `__PRIVATE_NEXTJS_INTERNALS_TREE`).
 *
 * Next.js's patched `window.history.replaceState` bails out of syncing
 * `useSearchParams()` whenever `data.__NA || data._N` is truthy (its loop
 * guard for internal router writes). Omitting those keys lets Next.js sync
 * the URL into the router and re-attach its internal state automatically via
 * `copyNextJsInternalHistoryState`, while keeping app keys such as
 * `__pjEntry` and `__pjDismiss` intact.
 */
function historyStateForShallowUpdate(): Record<string, unknown> | null {
  const current = window.history.state;
  if (!current || typeof current !== "object") return null;
  const next: Record<string, unknown> = {};
  let hasKeys = false;
  for (const [key, value] of Object.entries(
    current as Record<string, unknown>
  )) {
    if (
      key === "__NA" ||
      key === "_N" ||
      key === "__PRIVATE_NEXTJS_INTERNALS_TREE"
    ) {
      continue;
    }
    next[key] = value;
    hasKeys = true;
  }
  return hasKeys ? next : null;
}

/**
 * Writes query parameters in place: each entry of `changes` sets a parameter
 * (or, with `null`, drops it), the rest of the address stays, and the page
 * navigates without scrolling. `pending` is true while a server navigation runs.
 */
export function useParamWriter({ shallow = false }: ParamWriterOptions = {}) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [pending, start] = useTransition();

  const write = useCallback(
    (changes: Record<string, string | null>) => {
      const params = new URLSearchParams(searchParams.toString());
      for (const [name, value] of Object.entries(changes)) {
        if (value == null) params.delete(name);
        else params.set(name, value);
      }
      const query = params.toString();
      const nextUrl = query ? `${pathname}?${query}` : pathname;
      if (shallow) {
        window.history.replaceState(
          historyStateForShallowUpdate(),
          "",
          nextUrl
        );
        return;
      }
      start(() => {
        router.replace(nextUrl, {
          scroll: false,
        });
      });
    },
    [pathname, router, searchParams, shallow]
  );
  return { write, pending };
}
