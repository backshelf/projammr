"use client";

import { useHydrated } from "@workspace/ui/hooks/use-hydrated";
import * as React from "react";

/**
 * A form's submit button, disabled until the page has hydrated. Before that
 * the form's `onSubmit` is not listening and the browser submits by itself:
 * it loads the page again with every field, a password included, in the
 * address. With its submit button disabled a form ignores Enter as well.
 *
 * `data-waking` marks that moment, so it is not drawn as a refusal.
 */
export function SubmitButton({
  disabled,
  ...props
}: React.ComponentProps<"button">) {
  const waking = !useHydrated();
  return (
    <button
      {...props}
      type="submit"
      disabled={disabled || waking}
      data-waking={(waking && !disabled) || undefined}
    />
  );
}
