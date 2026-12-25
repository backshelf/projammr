"use client";

import { useCurrentRoute } from "@/hooks/use-current-route";
import { settingsProjectId } from "@/lib/settings/href";
import { usePathname } from "next/navigation";
import { createContext, use, useEffect, useState, type ReactNode } from "react";

const CurrentProjectIdContext = createContext<number | null>(null);

/** What the shell's server render read from the `currentProject` cookie. */
export type ShellProject = { id: number | null };

/**
 * The project the whole shell — sidebar, dock, palette — belongs to: the one
 * the URL names (`/project/:id`, `/settings/project/:id`), else the last one it
 * named, else the `currentProject` cookie.
 *
 * The shell's layout is shared by every signed-in page, so a client navigation
 * never renders it again and what it read from the cookie stays as it was at the
 * last full render. The project is therefore followed here, from the URL, and
 * written back to the cookie for the server's next render. `shell` is a new
 * object each time the server does render the layout, which is when its answer
 * (a project just left or deleted clears the cookie) replaces the one held here.
 */
export function CurrentProjectProvider({
  shell,
  children,
}: {
  shell: ShellProject;
  children: ReactNode;
}) {
  const current = useCurrentRoute();
  const pathname = usePathname();
  const routeProjectId =
    current?.projectId ?? settingsProjectId(pathname ?? "");

  const [held, setHeld] = useState({ shell, id: routeProjectId ?? shell.id });
  if (held.shell !== shell) {
    setHeld({ shell, id: routeProjectId ?? shell.id });
  } else if (routeProjectId !== null && routeProjectId !== held.id) {
    setHeld({ shell, id: routeProjectId });
  }

  useEffect(() => {
    if (routeProjectId === null) return;
    document.cookie = `currentProject=${routeProjectId}; Path=/; SameSite=Lax`;
  }, [routeProjectId]);

  return (
    <CurrentProjectIdContext value={routeProjectId ?? held.id}>
      {children}
    </CurrentProjectIdContext>
  );
}

/** The shell's project, or `null` when none has been opened. */
export function useCurrentProjectId(): number | null {
  return use(CurrentProjectIdContext);
}
