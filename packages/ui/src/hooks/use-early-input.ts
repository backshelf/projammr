"use client";

import { useHydrated } from "@workspace/ui/hooks/use-hydrated";
import * as React from "react";

/**
 * Keeps what somebody typed into a controlled field before the page hydrated.
 * Nobody heard those keystrokes, so React would put the field back to the
 * `value` it was rendered with. Returns the ref for the field, which also
 * fills `ref`.
 *
 * The typed text is played back as one `input` event. React skips an event
 * whose value it has already seen on the element, so the rendered value goes
 * in first and the typed one through the prototype's setter, which React does
 * not watch.
 */
export function useEarlyInput(
  value: React.ComponentProps<"input">["value"],
  ref: React.Ref<HTMLInputElement> | undefined
): React.RefObject<HTMLInputElement | null> {
  const fieldRef = React.useRef<HTMLInputElement>(null);
  React.useImperativeHandle<HTMLInputElement | null, HTMLInputElement | null>(
    ref,
    () => fieldRef.current,
    []
  );

  const hydrated = useHydrated();
  React.useEffect(() => {
    const field = fieldRef.current;
    if (hydrated || !field || value === undefined) return;
    const rendered = String(value ?? "");
    const typed = field.value;
    if (typed === rendered) return;
    field.value = rendered;
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value"
    )!.set!.call(field, typed);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  }, [hydrated, value]);

  return fieldRef;
}
