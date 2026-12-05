"use client";

import {
  AlertOctagon,
  AlertTriangle,
  CircleCheck,
  InfoCircle,
  Loader,
} from "@backshelf/icons";
import { useHaptics } from "@workspace/ui/components/haptics";
import { useIsMobile } from "@workspace/ui/hooks/use-mobile";
import { useTheme } from "next-themes";
import { useEffect, useRef } from "react";
import { Toaster as Sonner, useSonner, type ToasterProps } from "sonner";

/** Only a toast that carries a verdict buzzes — an `info` or `loading` toast
 *  is narration, and narration that buzzes is noise. */
const OUTCOMES = new Set(["success", "warning", "error"]);

/**
 * Rings each toast once as it arrives. Sonner has no "toast shown" callback,
 * so the live list is watched instead and the ids already rung are remembered
 * — a re-render of the same toast must not buzz again. Ids leave the set when
 * their toast does, so it stays the size of what is on screen.
 */
function ToastHaptics() {
  const { toasts } = useSonner();
  const haptic = useHaptics();
  const rungRef = useRef(new Set<string | number>());

  useEffect(() => {
    const live = new Set(toasts.map((toast) => toast.id));

    for (const toast of toasts) {
      if (rungRef.current.has(toast.id)) continue;
      if (OUTCOMES.has(String(toast.type))) {
        rungRef.current.add(toast.id);
        haptic();
      }
    }

    for (const id of rungRef.current) {
      if (!live.has(id)) rungRef.current.delete(id);
    }
  }, [toasts, haptic]);

  return null;
}

/**
 * `theme` is for an app that keeps its theme outside next-themes; without
 * one the toasts follow next-themes' theme.
 */
const Toaster = ({ theme, ...props }: ToasterProps) => {
  const { theme: nextTheme = "system" } = useTheme();
  const isMobile = useIsMobile();
  // Align toast offsets with the app's `<768px` phone tier (where `Dock`
  // lives) instead of Sonner's hardcoded 600px breakpoint, clearing both the
  // dock and the iOS soft keyboard.
  const bottomOffset = {
    bottom: isMobile
      ? "calc(var(--dock, 0px) + var(--keyboard, 0px) + 1rem)"
      : "calc(var(--dock, 0px) + 2rem)",
  };

  return (
    <>
      <ToastHaptics />
      <Sonner
        theme={theme ?? (nextTheme as ToasterProps["theme"])}
        className="toaster group"
        offset={bottomOffset}
        mobileOffset={bottomOffset}
        icons={{
          success: <CircleCheck className="size-4" />,
          info: <InfoCircle className="size-4" />,
          warning: <AlertTriangle className="size-4" />,
          error: <AlertOctagon className="size-4" />,
          loading: <Loader className="size-4 animate-spin" />,
        }}
        style={
          {
            "--normal-bg": "var(--popover)",
            "--normal-text": "var(--popover-foreground)",
            "--normal-border": "var(--border)",
            "--border-radius": "var(--radius)",
          } as React.CSSProperties
        }
        toastOptions={{
          classNames: {
            toast: "cn-toast",
          },
        }}
        {...props}
      />
    </>
  );
};

export { Toaster };
