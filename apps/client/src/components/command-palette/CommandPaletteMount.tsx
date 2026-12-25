"use client";

import { useCommandPalette } from "@/components/command-palette/command-palette-context";
import type {
  PaletteNoteItem,
  PaletteProjectItem,
  PaletteRecents,
  PaletteTrackItem,
} from "@/components/command-palette/local-search";
import {
  createPaletteLoader,
  type PaletteLoadedData,
} from "@/components/command-palette/palette-data";
import type { SettingResult } from "@/components/command-palette/settings-results";
import { useCurrentProjectId } from "@/components/layout/CurrentProjectProvider";
import { usePins } from "@/components/pins/PinsProvider";
import {
  recentSessions,
  recentTracks,
} from "@/components/sidebar/sidebar-lists";
import { useShellPolicy } from "@/lib/policies/provider";
import dynamic from "next/dynamic";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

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
 * Summaries are read through `browserApi` each time the palette opens; the last
 * ones loaded for the project show until the fresh ones land, so a reopened
 * palette searches locally at once. Focusing a palette trigger warms a project
 * that has none yet.
 */
export function CommandPaletteMount() {
  const { open, preloadCount } = useCommandPalette();
  const shell = useShellPolicy();

  const activeProjectId = useCurrentProjectId();
  const pins = usePins();

  const [load] = useState(createPaletteLoader);
  const [loaded, setLoaded] = useState<
    ReadonlyMap<number | null, PaletteLoadedData>
  >(() => new Map());
  const activeData = loaded.get(activeProjectId) ?? null;

  const refresh = useCallback(
    (projectId: number | null) =>
      load(projectId).then((data) => {
        setLoaded((current) => new Map(current).set(projectId, data));
      }),
    [load]
  );

  useEffect(() => {
    if (open) void refresh(activeProjectId);
  }, [open, activeProjectId, refresh]);

  const lastPreloadRef = useRef(0);
  const warm = activeData !== null;
  useEffect(() => {
    if (preloadCount === lastPreloadRef.current) return;
    lastPreloadRef.current = preloadCount;
    if (!warm) void refresh(activeProjectId);
  }, [preloadCount, warm, activeProjectId, refresh]);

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
      tracks: recentTracks(
        recents.tracks.filter(
          ({ id, archivedAt }) =>
            archivedAt !== null || !pins?.isPinned({ kind: "track", id })
        ),
        shell
      ).map(toTrackItem),
      sessions: recentSessions(recents.sessions, shell).map((session) => ({
        ...session,
        artwork: session.artwork ?? null,
      })),
      indexTracks,
      indexSessions,
      notes: [...notes],
      projects: [...projects],
    };
  }, [recents, notes, projects, shell, pins]);

  const [everOpened, setEverOpened] = useState(false);
  if (open && !everOpened) setEverOpened(true);
  if (!open && !everOpened) return null;
  return <CommandPalette recents={sliced} settings={settings} />;
}
