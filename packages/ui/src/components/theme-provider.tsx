"use client";

import { isTypingTarget } from "@workspace/ui/lib/keymap";
import { ThemeProvider as NextThemesProvider, useTheme } from "next-themes";
import * as React from "react";

/**
 * `bindThemeHotkey` enables the provider's own `d` listener on `window`. It
 * defaults to `false` so surfaces without a remappable keymap registry do not
 * bind an unremappable single-character shortcut (WCAG 2.2 SC 2.1.4). Apps
 * with a hotkey registry bind `toggle-theme` there instead.
 */
function ThemeProvider({
  bindThemeHotkey = false,
  children,
  ...props
}: React.ComponentProps<typeof NextThemesProvider> & {
  bindThemeHotkey?: boolean;
}) {
  return (
    <NextThemesProvider
      attribute="class"
      defaultTheme="system"
      enableSystem
      disableTransitionOnChange
      {...props}
    >
      {bindThemeHotkey ? <ThemeHotkey /> : null}
      {children}
    </NextThemesProvider>
  );
}

function ThemeHotkey() {
  const { resolvedTheme, setTheme } = useTheme();
  const toggle = React.useCallback(
    () => setTheme(resolvedTheme === "dark" ? "light" : "dark"),
    [resolvedTheme, setTheme]
  );
  useThemeHotkey(toggle);
  return null;
}

/**
 * Calls `toggle` when a bare `d` is pressed anywhere outside a text field:
 * the theme shortcut for an app with no hotkey registry to bind it in.
 */
function useThemeHotkey(toggle: () => void) {
  React.useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.defaultPrevented || event.repeat) {
        return;
      }

      if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) {
        return;
      }

      if (event.key.toLowerCase() !== "d") {
        return;
      }

      if (isTypingTarget(event.target)) {
        return;
      }

      toggle();
    }

    window.addEventListener("keydown", onKeyDown);

    return () => {
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [toggle]);
}

export { ThemeProvider, useTheme, useThemeHotkey };
