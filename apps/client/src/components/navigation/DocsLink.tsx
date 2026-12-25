import { cn } from "@workspace/ui/lib/utils";
import type { ReactNode } from "react";

/** A link to a page of the public docs, which opens in a tab of its own. */
export function DocsLink({
  href,
  className,
  children,
}: {
  /** One of `DOCS` (`@workspace/ui/lib/site`). */
  href: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer"
      className={cn(
        "text-ink underline decoration-rule underline-offset-4 motion-ink hover:decoration-ink-soft focus-visible:decoration-ink coarse:inline-flex coarse:min-h-11 coarse:items-center",
        className
      )}
    >
      {children}
      <span className="sr-only"> (opens in a new tab)</span>
    </a>
  );
}
