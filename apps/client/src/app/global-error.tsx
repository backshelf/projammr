"use client";

import { CenteredPageShell } from "@/components/auth/CenteredPageShell";
import { DARK_SCHEME_QUERY } from "@/lib/theme/script";
import { PROJECTS_HREF } from "@/lib/utils";
import { Button } from "@workspace/ui/components/button";
import { cn } from "@workspace/ui/lib/utils";
import { useSyncExternalStore } from "react";
import "@workspace/ui/styles/globals.css";

const subscribe = (onChange: () => void) => {
  const query = window.matchMedia(DARK_SCHEME_QUERY);
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
};

/**
 * An error the root layout itself threw, or one above every other boundary.
 * It stands in for the whole document, so it brings its own styles, follows
 * the system's colour scheme, and leaves by a full page load: nothing of the
 * app around it can be counted on.
 */
export default function GlobalError({ retry }: { retry: () => void }) {
  const dark = useSyncExternalStore(
    subscribe,
    () => window.matchMedia(DARK_SCHEME_QUERY).matches,
    () => false
  );
  return (
    <html lang="en" className={cn("antialiased", dark && "dark")}>
      <head>
        <title>Something went wrong</title>
      </head>
      <body className="flex h-dvh flex-col">
        <CenteredPageShell
          title="This page couldn't load"
          body="Your work is safe. Try again, or head back to your projects."
        >
          <div className="flex items-center gap-2">
            <Button onClick={() => retry()}>Try again</Button>
            <Button variant="ghost" asChild>
              <a href={PROJECTS_HREF}>Back to projects</a>
            </Button>
          </div>
        </CenteredPageShell>
      </body>
    </html>
  );
}
