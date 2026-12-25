"use client";

import { canNavigateBackInApp } from "@/components/dock/BackLink";
import { useParamWriter } from "@/hooks/use-param-writer";
import { SET_COMMENT_PARAM } from "@/lib/set-comment";
import { STUDIO_RETURN_PARAM } from "@/lib/studio-return";
import { useLatestRef } from "@workspace/ui/hooks/use-latest-ref";
import { shallowUrl } from "@workspace/ui/lib/shallow-url";
import { useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useRef } from "react";

const CLOSED = {
  studio: null,
  session: null,
  branch: null,
  from: null,
  to: null,
  checkpoints: null,
  [STUDIO_RETURN_PARAM]: null,
  [SET_COMMENT_PARAM]: null,
};

/**
 * The two ways out of the studio drawer. `close` puts it away and stays on the
 * track. `dismiss`, for its X, Escape and Back, does the same and then goes
 * back to the page the set was opened from, when a set's link opened the drawer
 * and that page is in this tab's history.
 */
export function useCloseStudio(open: boolean) {
  const routerRef = useLatestRef(useRouter());
  const returns = useSearchParams().get(STUDIO_RETURN_PARAM) != null;
  const { write } = useParamWriter({ shallow: true });
  const leavingRef = useRef(false);

  const close = useCallback(() => write(CLOSED), [write]);
  const dismiss = useCallback(() => {
    leavingRef.current = returns;
    write(CLOSED);
  }, [returns, write]);

  useEffect(() => {
    if (open || !leavingRef.current) return;
    leavingRef.current = false;
    const leave = () => {
      if (canNavigateBackInApp()) routerRef.current.back();
    };
    // Where Back is caught with a history entry of its own (`useDismissBack`),
    // that entry is on its way out: the page before is the one after it.
    if (shallowUrl.readState().dismiss === undefined) {
      leave();
      return;
    }
    window.addEventListener("popstate", leave, { once: true });
    return () => window.removeEventListener("popstate", leave);
  }, [open, routerRef]);

  return { close, dismiss };
}
