import {
  createContext,
  use,
  useCallback,
  useEffect,
  useRef,
  type RefObject,
} from "react";
import { useLatestRef } from "@workspace/ui/hooks/use-latest-ref";

import type { Platform } from "./ipc";
import { ariaModShortcut, formatModShortcut } from "./platform";

/** What a screen with something to commit hands the panel: take `mod+Enter`, and let go of it when the screen goes. */
export type ClaimCommit = (run: () => void) => () => void;

/** Display badge for the commit shortcut (`⌘↩` on macOS, `Ctrl+Enter` on Windows & Linux). */
export function commitShortcutLabel(platform: Platform): string {
  return formatModShortcut("Enter", platform);
}

/** `aria-keyshortcuts` value for the commit shortcut (`Meta+Enter` on macOS, `Control+Enter` on Windows & Linux). */
export function commitShortcutAria(platform: Platform): string {
  return ariaModShortcut("Enter", platform);
}

/**
 * Holds the one handler `mod+Enter` (`⌘↩` / `Ctrl+Enter`) runs. The panel owns the window's single keymap, which
 * treats a key it matched as handled, so the commit box cannot listen for the key itself: it claims the key here, and
 * the panel runs the claim. Returns the claim to provide below and the function the keymap's `commit` command calls.
 */
export function useCommitShortcutSlot(): {
  claim: ClaimCommit;
  run: () => void;
} {
  const heldRef: RefObject<(() => void) | null> = useRef(null);

  const claim = useCallback<ClaimCommit>(
    (run) => {
      heldRef.current = run;
      return () => {
        if (heldRef.current === run) heldRef.current = null;
      };
    },
    [heldRef]
  );
  const run = useCallback(() => heldRef.current?.(), [heldRef]);
  return { claim, run };
}

const CommitShortcutContext = createContext<ClaimCommit | null>(null);

/** Provides the claim `useCommitShortcutSlot` returned to every screen below it. */
export const CommitShortcutProvider = CommitShortcutContext.Provider;

/** Makes `mod+Enter` (`⌘↩` / `Ctrl+Enter`) run `run` for as long as the caller is mounted. */
export function useCommitShortcut(run: () => void): void {
  const claim = use(CommitShortcutContext);
  if (!claim) throw new Error("CommitShortcutProvider is missing.");
  const latest = useLatestRef(run);
  useEffect(() => claim(() => latest.current()), [claim, latest]);
}
