import { cn } from "@workspace/ui/lib/utils";
import * as React from "react";

/** A native checkbox tinted with the page's artwork colour. */
function Checkbox({
  className,
  ...props
}: Omit<React.ComponentProps<"input">, "type">) {
  return (
    <input
      type="checkbox"
      data-slot="checkbox"
      className={cn(
        "relative block flex-none cursor-pointer accent-[var(--art)] motion-ink focus-visible:ring-2 focus-visible:ring-art/40 focus-visible:outline-hidden disabled:cursor-not-allowed disabled:opacity-50 coarse:after:absolute coarse:after:-inset-3.5 coarse:after:content-['']",
        className
      )}
      {...props}
    />
  );
}

export { Checkbox };
