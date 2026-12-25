import { ClientCommandBar } from "@/components/command-bar/ClientCommandBar";
import { CommandPaletteMount } from "@/components/command-palette/CommandPaletteMount";
import { CommandPaletteProvider } from "@/components/command-palette/command-palette-context";
import { CopyTextProvider } from "@/components/copy-text/CopyTextProvider";
import { DeepLinkProvider } from "@/components/deep-link/DeepLinkProvider";
import { CommandProvider } from "@/components/commands/provider";
import { Dock } from "@/components/dock/Dock";
import { DockBridgeProvider } from "@/components/dock/DockContext";
import { JobsProvider } from "@/components/jobs/JobsProvider";
import { FeedbackProvider } from "@/components/feedback/FeedbackProvider";
import { ShortcutsOverlay } from "@/components/hotkeys/ShortcutsOverlay";
import { InstallSheet } from "@/components/pwa/InstallSheet";
import { CurrentProjectProvider } from "@/components/layout/CurrentProjectProvider";
import { RailStateProvider } from "@/components/layout/RailStateProvider";
import {
  RAIL_COOKIE,
  railCollapsedFromCookie,
} from "@/components/layout/rail-cookie";
import { MusicPlayer } from "@/components/music-player/MusicPlayer";
import { MusicPlayerProvider } from "@/components/music-player/MusicPlayerProvider";
import { NowPlayingHost } from "@/components/music-player/NowPlayingHost";
import { playerInitial } from "@/components/music-player/player-initial";
import { PinsProvider } from "@/components/pins/PinsProvider";
import { AppPullToRefresh } from "@/components/pwa/AppPullToRefresh";
import { ClearImageCache } from "@/components/pwa/ClearImageCache";
import { AppSidebar } from "@/components/sidebar/AppSidebar";
import { AppSidebarProvider } from "@/components/sidebar/AppSidebarProvider";
import { FloatingSidebarReveal } from "@/components/sidebar/SidebarReveal";
import { PageDropGuard } from "@/components/uploads/page-drop";
import { PoliciesProvider } from "@/lib/policies/provider";
import { parseId } from "@/lib/route-pattern";
import { cachedPolicies } from "@/lib/policies/server";
import { getCachedSession, isSignedOut, sessionUser } from "@/lib/session";
import { resolveViewportTier } from "@/lib/viewport";
import { ViewportProvider } from "@workspace/ui/hooks/use-mobile";
import { cookies, headers } from "next/headers";
import { randomUUID } from "node:crypto";

/**
 * The signed-in shell: sidebar, player, dock and the command registry and
 * palette they need. A signed-out reader — or a guest holding nothing but an
 * anonymous session — gets the bare canvas instead, which is all the sign-in
 * and invite pages want.
 *
 * Routes that are standalone for everyone, `/share/:token` among them, sit
 * outside this group and never mount any of it.
 */
export default async function AppLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const [session, cookieStore, headerStore] = await Promise.all([
    getCachedSession(),
    cookies(),
    headers(),
  ]);
  const initialTier = resolveViewportTier(headerStore);
  const isAuthed = !isSignedOut(session);

  if (!isAuthed) {
    return (
      <ViewportProvider initialTier={initialTier}>
        <main
          id={"main-content"}
          tabIndex={-1}
          className={
            "flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden focus:outline-hidden"
          }
        >
          <ClearImageCache />
          <div className={"min-h-0 flex-1 overflow-hidden"}>{children}</div>
        </main>
      </ViewportProvider>
    );
  }

  const policies = await cachedPolicies();

  const shellProject = {
    id: parseId(cookieStore.get("currentProject")?.value ?? ""),
  };

  return (
    <ViewportProvider initialTier={initialTier}>
      <CopyTextProvider>
        <DeepLinkProvider>
          <PoliciesProvider policies={policies}>
            <CurrentProjectProvider shell={shellProject}>
              <PinsProvider>
                <FeedbackProvider renderId={randomUUID()}>
                  <MusicPlayerProvider
                    initial={playerInitial(policies)}
                    listener={sessionUser(session)?.id ?? null}
                    mountNowPlaying={false}
                  >
                    <JobsProvider>
                      <CommandPaletteProvider>
                        <AppSidebarProvider
                          defaultOpen={
                            cookieStore.get("sidebar_state")?.value !== "false"
                          }
                          // The wrapper is the body's flex item; its own `min-h-svh`
                          // would overrun the body when something sits above it.
                          className={"min-h-0 flex-1"}
                        >
                          <RailStateProvider
                            initialCollapsed={railCollapsedFromCookie(
                              cookieStore.get(RAIL_COOKIE)?.value
                            )}
                          >
                            <CommandProvider>
                              <DockBridgeProvider>
                                <a
                                  href={"#main-content"}
                                  className={
                                    "sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50 focus:rounded-md focus:border focus:border-rule-strong focus:bg-paper focus:px-3 focus:py-2 focus:text-small focus:text-ink focus:shadow-overlay focus:ring-2 focus:ring-art focus:outline-hidden"
                                  }
                                >
                                  Skip to content
                                </a>
                                <ShortcutsOverlay />
                                <InstallSheet />
                                <PageDropGuard />
                                <AppSidebar
                                  hasCurrentProject={shellProject.id != null}
                                />
                                <MusicPlayer />
                                <NowPlayingHost />
                                <FloatingSidebarReveal />
                                <Dock />
                                <CommandPaletteMount />
                                <main
                                  id={"main-content"}
                                  tabIndex={-1}
                                  className={
                                    "flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden focus:outline-hidden"
                                  }
                                >
                                  <ClientCommandBar edge="top" />
                                  <AppPullToRefresh>
                                    {children}
                                  </AppPullToRefresh>
                                  <ClientCommandBar edge="bottom" />
                                </main>
                              </DockBridgeProvider>
                            </CommandProvider>
                          </RailStateProvider>
                        </AppSidebarProvider>
                      </CommandPaletteProvider>
                    </JobsProvider>
                  </MusicPlayerProvider>
                </FeedbackProvider>
              </PinsProvider>
            </CurrentProjectProvider>
          </PoliciesProvider>
        </DeepLinkProvider>
      </CopyTextProvider>
    </ViewportProvider>
  );
}
