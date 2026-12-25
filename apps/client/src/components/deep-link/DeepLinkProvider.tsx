"use client";

import { DeepLinkFallbackDialog } from "@/components/deep-link/DeepLinkFallbackDialog";
import { useDeepLink } from "@/components/deep-link/use-deep-link";
import { DIT_SETUP_HREF } from "@/lib/dit";
import { createContext, type ReactNode, use, useCallback } from "react";

type OpenDeepLinkFn = (href: string) => void;

const DeepLinkContext = createContext<OpenDeepLinkFn | null>(null);

const NeedsDitContext = createContext<(() => void) | null>(null);

const goToDitSetup = () => window.location.assign(DIT_SETUP_HREF);

const fallbackOpenDeepLink: OpenDeepLinkFn = (href) => {
  window.location.href = href;
};

/**
 * Mounts the desktop-app deep-link fallback dialog once for the signed-in shell
 * and shares one `open` function through context, so table rows and log items
 * never mount a dialog instance per row.
 */
export function DeepLinkProvider({ children }: { children: ReactNode }) {
  const { open, fallbackOpen, setFallbackOpen } = useDeepLink();
  const explain = useCallback(() => setFallbackOpen(true), [setFallbackOpen]);

  return (
    <DeepLinkContext value={open}>
      <NeedsDitContext value={explain}>
        {children}
        <DeepLinkFallbackDialog
          open={fallbackOpen}
          onOpenChange={setFallbackOpen}
        />
      </NeedsDitContext>
    </DeepLinkContext>
  );
}

/**
 * Says what dit is and where to get it, for a control that needs one none of
 * the caller's computers is running. The same dialog an unanswered link shows.
 */
export function useNeedsDit(): () => void {
  return use(NeedsDitContext) ?? goToDitSetup;
}

/**
 * Opens a `projammr://` link through the app-level `DeepLinkProvider`, showing
 * the single shared fallback dialog if no desktop handler answers.
 */
export function useOpenDeepLink(): OpenDeepLinkFn {
  return use(DeepLinkContext) ?? fallbackOpenDeepLink;
}
