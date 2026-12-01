"use client";

import { useKeyboardInset } from "@workspace/ui/hooks/use-keyboard-inset";
import { usePathname } from "next/navigation";
import { useEffect, useRef } from "react";

let inAppNavigated = false;

/**
 * Whether the current browser tab has performed at least one client-side route
 * change within this app, used by `BackLink` to distinguish in-app visits from
 * cold landings when the Navigation API is absent.
 */
export function hasInAppNavigation(): boolean {
  return inAppNavigated;
}

/**
 * Root-level mount that mirrors the iOS soft keyboard height into
 * `body[data-keyboard]` and `--keyboard` across every route (signed-in,
 * signed-out, and `/share/[token]`), and tracks whether the user has navigated
 * within the app.
 */
export function KeyboardInsetSync() {
  const keyboardInset = useKeyboardInset();
  const hasKeyboard = keyboardInset > 0;
  const pathname = usePathname();
  const initialPathnameRef = useRef(pathname);

  useEffect(() => {
    document.body.toggleAttribute("data-keyboard", hasKeyboard);
    document.body.style.setProperty("--keyboard", `${keyboardInset}px`);
    return () => {
      document.body.removeAttribute("data-keyboard");
      document.body.style.removeProperty("--keyboard");
    };
  }, [hasKeyboard, keyboardInset]);

  useEffect(() => {
    if (pathname !== initialPathnameRef.current) {
      inAppNavigated = true;
    }
  }, [pathname]);

  return null;
}
