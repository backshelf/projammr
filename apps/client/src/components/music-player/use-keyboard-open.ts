"use client";

import { useKeyboardInset } from "@workspace/ui/hooks/use-keyboard-inset";
import { useSyncExternalStore } from "react";

const subscribeBodyKeyboard = (onChange: () => void): (() => void) => {
  if (typeof document === "undefined" || !document.body) return () => {};
  const observer = new MutationObserver(onChange);
  observer.observe(document.body, {
    attributes: true,
    attributeFilter: ["data-keyboard"],
  });
  return () => observer.disconnect();
};

const readBodyKeyboard = (): boolean => {
  if (typeof document === "undefined" || !document.body) return false;
  return document.body.hasAttribute("data-keyboard");
};

/**
 * Whether a soft keyboard is currently open, from either the live viewport
 * inset hook or the `body[data-keyboard]` attribute mirrored by
 * `KeyboardInsetSync`.
 */
export function useKeyboardOpen(): boolean {
  const inset = useKeyboardInset();
  const bodyHasKeyboard = useSyncExternalStore(
    subscribeBodyKeyboard,
    readBodyKeyboard,
    () => false
  );
  return inset > 0 || bodyHasKeyboard;
}
