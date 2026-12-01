"use client";

import { useCommandPalette } from "@/components/command-palette/command-palette-context";
import type {
  PaletteNoteItem,
  PaletteProjectItem,
  PaletteRecents,
  PaletteSessionItem,
  PaletteTrackItem,
} from "@/components/command-palette/local-search";
import type { SettingResult } from "@/components/command-palette/settings-results";
import { usePublishCommandContext } from "@/components/commands/provider";
import {
  recentSessions,
  recentTracks,
} from "@/components/sidebar/sidebar-lists";
import { useShellPolicy } from "@/lib/policies/provider";
import dynamic from "next/dynamic";
import { useMemo, useState } from "react";

const CommandPalette = dynamic(
  () =>
    import("@/components/command-palette/CommandPalette").then(
      (mod) => mod.CommandPalette
    ),
  { ssr: false }
);

/** What the server hands over: the project's whole summary lists, newest first,
 *  which the shell policy slices for empty-query recents while keeping the full
 *  lists for 0ms local search. */
export type UnslicedPaletteRecents = Omit<
  PaletteRecents,
  "tracks" | "sessions" | "indexTracks" | "indexSessions" | "notes" | "projects"
> & {
  tracks: (PaletteTrackItem & { archivedAt: string | null })[];
  sessions: (PaletteSessionItem & { archived: boolean })[];
};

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

/**
 * Mounts the command palette on the client only. The palette renders nothing
 * until opened, so the browser never needs server-rendered markup for it —
 * this keeps cmdk, the prefix-command machinery and `collection-op.ts` out of
 * every page's first-load bundle.
 *
 * Recents for the empty state are sliced here so the shell policy's count and
 * archived-skipping apply live, while the full summary lists stay attached for
 * instant 0ms search.
 */
export function CommandPaletteMount({
  recents,
  notes = NO_NOTES,
  projects = NO_PROJECTS,
  settings,
}: {
  recents?: UnslicedPaletteRecents;
  notes?: readonly PaletteNoteItem[];
  projects?: readonly PaletteProjectItem[];
  settings?: readonly SettingResult[];
}) {
  const shell = useShellPolicy();
  const sliced = useMemo<PaletteRecents | undefined>(() => {
    if (!recents) {
      if (notes.length === 0 && projects.length === 0) return undefined;
      return {
        projectId: 0,
        canEdit: false,
        allTracks: [],
        tracks: [],
        sessions: [],
        notes: [...notes],
        projects: [...projects],
      };
    }

    return {
      ...recents,
      tracks: recentTracks(recents.tracks, shell).map(toTrackItem),
      sessions: recentSessions(recents.sessions, shell).map((session) => ({
        ...session,
        artwork: session.artwork ?? null,
      })),
      indexTracks: recents.tracks.map(toTrackItem),
      indexSessions: recents.sessions.map((session) => ({
        ...session,
        artwork: session.artwork ?? null,
      })),
      notes: [...notes],
      projects: [...projects],
    };
  }, [recents, notes, projects, shell]);

  usePublishCommandContext(recents ? (sliced ?? null) : null);
  const { open } = useCommandPalette();
  const [everOpened, setEverOpened] = useState(false);
  if (open && !everOpened) setEverOpened(true);
  if (!open && !everOpened) return null;
  return <CommandPalette recents={sliced} settings={settings} />;
}
