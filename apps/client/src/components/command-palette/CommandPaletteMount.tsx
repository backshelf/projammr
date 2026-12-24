"use client";

import { useCommandPalette } from "@/components/command-palette/command-palette-context";
import type {
  PaletteNoteItem,
  PaletteProjectItem,
  PaletteRecents,
  PaletteTrackItem,
} from "@/components/command-palette/local-search";
import {
  getCachedPaletteData,
  loadPaletteData,
  type PaletteLoadedData,
} from "@/components/command-palette/palette-data";
import type { SettingResult } from "@/components/command-palette/settings-results";
import {
  recentSessions,
  recentTracks,
} from "@/components/sidebar/sidebar-lists";
import { useCurrentRoute } from "@/hooks/use-current-route";
import { useShellPolicy } from "@/lib/policies/provider";
import { settingsProjectId } from "@/lib/settings/href";
import dynamic from "next/dynamic";
import { usePathname } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";

const CommandPalette = dynamic(
  () =>
    import("@/components/command-palette/CommandPalette").then(
      (mod) => mod.CommandPalette
    ),
  { ssr: false }
);

const toTrackItem = (
  track: PaletteTrackItem & { archivedAt: string | null }
): PaletteTrackItem => ({
  id: track.id,
  title: track.title,
  artists: track.artists,
  collectionTitle: track.collectionTitle,
  bpm: track.bpm,
  musicalKey: track.musicalKey,
  status: track.status,
  archived: track.archived,
  artwork: track.artwork ?? null,
});

const NO_NOTES: readonly PaletteNoteItem[] = [];
const NO_PROJECTS: readonly PaletteProjectItem[] = [];
const NO_SETTINGS: readonly SettingResult[] = [];

/**
 * Mounts the command palette on the client only with no eager server payloads.
 * Summaries are fetched on demand through `browserApi` when the user first
 * opens the palette or focuses a palette trigger, then cached per project in
 * client memory so subsequent opens in the same project resolve locally in 0ms.
 */
export function CommandPaletteMount({
  currentProjectId = null,
}: {
  currentProjectId?: number | null;
}) {
  const { open, preloadCount } = useCommandPalette();
  const current = useCurrentRoute();
  const pathname = usePathname();
  const shell = useShellPolicy();

  const activeProjectId =
    current?.projectId ??
    settingsProjectId(pathname) ??
    currentProjectId ??
    null;

  const [loaded, setLoaded] = useState<{
    projectId: number | null;
    data: PaletteLoadedData;
  } | null>(null);
  const lastPreloadRef = useRef(0);

  useEffect(() => {
    const preloadRequested = preloadCount > lastPreloadRef.current;
    if (preloadRequested) {
      lastPreloadRef.current = preloadCount;
    }
    if (!open && !preloadRequested) return;

    let cancelled = false;
    void loadPaletteData(activeProjectId).then((data) => {
      if (cancelled) return;
      setLoaded({ projectId: activeProjectId, data });
    });

    return () => {
      cancelled = true;
    };
  }, [open, preloadCount, activeProjectId]);

  const cached = getCachedPaletteData(activeProjectId);
  const activeData =
    cached ?? (loaded?.projectId === activeProjectId ? loaded.data : null);

  const recents = activeData?.recents;
  const notes = activeData?.notes ?? NO_NOTES;
  const projects = activeData?.projects ?? NO_PROJECTS;
  const settings = activeData?.settings ?? NO_SETTINGS;

  const sliced = useMemo<PaletteRecents | undefined>(() => {
    if (!recents) {
      if (notes.length === 0 && projects.length === 0) return undefined;
      return {
        projectId: 0,
        canEdit: false,
        tracks: [],
        sessions: [],
        notes: [...notes],
        projects: [...projects],
      };
    }

    const indexTracks = recents.tracks.map(toTrackItem);
    const indexSessions = recents.sessions.map((session) => ({
      ...session,
      artwork: session.artwork ?? null,
    }));

    return {
      ...recents,
      tracks: recentTracks(recents.tracks, shell).map(toTrackItem),
      sessions: recentSessions(recents.sessions, shell).map((session) => ({
        ...session,
        artwork: session.artwork ?? null,
      })),
      indexTracks,
      indexSessions,
      notes: [...notes],
      projects: [...projects],
    };
  }, [recents, notes, projects, shell]);

  const [everOpened, setEverOpened] = useState(false);
  if (open && !everOpened) setEverOpened(true);
  if (!open && !everOpened) return null;
  return <CommandPalette recents={sliced} settings={settings} />;
}
