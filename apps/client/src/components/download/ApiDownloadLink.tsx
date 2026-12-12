"use client";

import { downloadFromApi } from "@/lib/download";
import { type ComponentProps, type MouseEvent, useRef, useState } from "react";
import { toast } from "sonner";

export interface ApiDownloadLinkProps extends Omit<
  ComponentProps<"a">,
  "download"
> {
  fallbackFilename: string;
}

/**
 * An `<a>` link to an authenticated API download route that fetches the
 * response rather than handing a bare `<a download>` navigation to the browser.
 * Preserves `href` and `download={fallbackFilename}` for accessibility and
 * context-menu saves, while surfacing non-2xx server errors as toasts instead
 * of letting the browser save an error body as `set.txt` / `archive.txt`.
 */
export function ApiDownloadLink({
  fallbackFilename,
  href,
  onClick,
  children,
  ...props
}: ApiDownloadLinkProps) {
  const [pending, setPending] = useState(false);
  const pendingRef = useRef(false);

  const handleClick = (e: MouseEvent<HTMLAnchorElement>) => {
    onClick?.(e);
    if (e.defaultPrevented) return;
    if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) {
      return;
    }
    if (!href) return;
    e.preventDefault();
    if (pendingRef.current) return;

    pendingRef.current = true;
    setPending(true);
    void downloadFromApi(href, fallbackFilename)
      .catch((error: unknown) => {
        toast.error(error instanceof Error ? error.message : "Download failed");
      })
      .finally(() => {
        pendingRef.current = false;
        setPending(false);
      });
  };

  return (
    <a
      {...props}
      href={href}
      download={fallbackFilename}
      aria-busy={pending || undefined}
      onClick={handleClick}
    >
      {children}
    </a>
  );
}
