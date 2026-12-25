"use client";

import { RecordSleeve, SearchIconSlot } from "@/components/art/RecordSleeve";
import { emptyQueryGroups } from "@/components/command-palette/empty-groups";
import {
  searchResultKey,
  type PaletteCollectionItem,
  type PaletteRecents,
  type PaletteTrackItem,
  type SearchScopeId,
} from "@/components/command-palette/local-search";
import {
  actionGroups,
  SEARCH_LIMIT,
  type PaletteCommand,
  type PlayTarget,
} from "@/components/command-palette/palette-types";
import {
  CollectionSearchRow,
  NoteSearchRow,
  PlayableRow,
  SettingSearchRow,
  StudioSearchRow,
  TrackSearchRow,
  TypedCommandRow,
} from "@/components/command-palette/SearchRows";
import {
  settingResultKey,
  type SettingResult,
} from "@/components/command-palette/settings-results";
import type { PrefixCommand } from "@/components/command-palette/prefix/types";
import type { TabQuickJump } from "@/components/command-palette/tab-shortcuts";
import type { SearchResult } from "@/components/command-palette/use-search";
import type { PinnedItem } from "@/components/sidebar/sidebar-lists";
import type { ListedCommand } from "@/components/commands/types";
import type { PaletteEmptyGroup } from "@/lib/policies/shell";
import type { ParsedRoute } from "@/lib/route-parser";
import { noteHref } from "@/lib/utils";
import { Disc } from "@backshelf/icons";
import {
  CommandEmpty,
  CommandGroup,
  CommandItem,
  CommandShortcut,
} from "@workspace/ui/components/command";
import { Fragment, type ReactNode } from "react";

type PaletteEmptyViewProps = {
  effectiveScope: SearchScopeId;
  projectId: number | undefined;
  recents: PaletteRecents | undefined;
  listedRecents: PaletteRecents | undefined;
  /** The viewer's own pins, which the recents leave out. */
  pinned: PinnedItem<PaletteTrackItem, PaletteCollectionItem>[];
  recentCollections: NonNullable<PaletteRecents["collections"]>;
  recentTracks: NonNullable<PaletteRecents["tracks"]>;
  recentSessions: NonNullable<PaletteRecents["sessions"]>;
  paletteCommands: readonly PaletteCommand[];
  paletteEmptyGroups: readonly PaletteEmptyGroup[];
  quickJumps: readonly TabQuickJump[];
  /** Typed commands to show by example. */
  typedExamples: readonly PrefixCommand[];
  settings: readonly SettingResult[];
  canPlay: boolean;
  commandShortcut: (command: ListedCommand) => ReactNode;
  onGo: (href: string) => void;
  onSelectRoute: (route: ParsedRoute) => void;
  onOpenResult: (result: SearchResult) => void;
  onRunCommand: (command: PaletteCommand) => void;
  onPickCandidate: (command: PrefixCommand) => void;
  onPlay: (target: PlayTarget) => void;
};

export function PaletteEmptyView({
  effectiveScope,
  projectId,
  recents,
  listedRecents,
  pinned,
  recentCollections,
  recentTracks,
  recentSessions,
  paletteCommands,
  paletteEmptyGroups,
  quickJumps,
  typedExamples,
  settings,
  canPlay,
  commandShortcut,
  onGo,
  onSelectRoute,
  onOpenResult,
  onRunCommand,
  onPickCandidate,
  onPlay,
}: PaletteEmptyViewProps) {
  // A quick jump is the same command under its phone gesture.
  const jumped = new Set(quickJumps.map(({ commandId }) => commandId));
  const emptyQueryActions = paletteCommands.filter(
    (command) => !command.palette.hidden && !jumped.has(command.id)
  );
  const emptyQuery = emptyQueryGroups(paletteEmptyGroups, {
    pinned: pinned.length,
    actions: emptyQueryActions.length,
    "recent-tracks": recentTracks.length,
    "recent-sessions": recentSessions.length,
    collections: recentCollections.length,
    typed: typedExamples.length,
  });

  const collectionRow = (col: PaletteCollectionItem, itemValue: string) => {
    const count = `${col.trackCount} ${col.trackCount === 1 ? "track" : "tracks"}`;
    return (
      <PlayableRow
        key={itemValue}
        playLabel={`Play ${col.title}`}
        onPlay={
          canPlay
            ? () =>
                onPlay({
                  kind: "collection",
                  id: col.id,
                  title: col.title,
                })
            : undefined
        }
      >
        <CommandItem
          value={itemValue}
          onSelect={() =>
            onSelectRoute({ kind: "collection", collectionId: col.id })
          }
          className={canPlay ? "pr-10" : undefined}
        >
          <RecordSleeve artwork={col.artwork} kind="collection" />
          <span className="min-w-0 flex-1">
            <span className="block truncate font-medium text-ink">
              {col.title}
            </span>
            <span className="block truncate font-mono text-micro text-ink-soft tabular-nums">
              {count}
            </span>
          </span>
        </CommandItem>
      </PlayableRow>
    );
  };

  const trackRow = (track: PaletteTrackItem, itemValue: string) => {
    const meta = [
      track.artists?.length ? track.artists.join(", ") : null,
      track.collectionTitle,
      track.bpm ? `${track.bpm} BPM` : null,
      track.musicalKey,
    ]
      .filter(Boolean)
      .join(" · ");
    return (
      <PlayableRow
        key={itemValue}
        playLabel={`Play ${track.title}`}
        onPlay={
          canPlay
            ? () =>
                onPlay({
                  kind: "track",
                  id: track.id,
                  title: track.title,
                })
            : undefined
        }
      >
        <CommandItem
          value={itemValue}
          onSelect={() => onSelectRoute({ kind: "track", trackId: track.id })}
          className={canPlay ? "pr-10" : undefined}
        >
          <RecordSleeve artwork={track.artwork} kind="track" />
          <span className="min-w-0 flex-1">
            <span className="block truncate font-medium text-ink">
              {track.title}
            </span>
            {meta && (
              <span className="block truncate font-mono text-micro text-ink-soft tabular-nums">
                {meta}
              </span>
            )}
          </span>
        </CommandItem>
      </PlayableRow>
    );
  };

  const emptyGroup: Record<PaletteEmptyGroup, ReactNode> = {
    pinned: (
      <CommandGroup heading="Pinned">
        {pinned.map((item) =>
          item.kind === "track"
            ? trackRow(item.row, `pinned-track-${item.row.id}`)
            : collectionRow(item.row, `pinned-collection-${item.row.id}`)
        )}
      </CommandGroup>
    ),
    collections: (
      <CommandGroup heading="Collections">
        {recentCollections.map((col) =>
          collectionRow(col, `recent-collection-${col.id}`)
        )}
      </CommandGroup>
    ),
    typed: (
      <CommandGroup heading="Type a command">
        {typedExamples.map((command) => (
          <TypedCommandRow
            key={command.id}
            command={command}
            onSelect={() => onPickCandidate(command)}
          />
        ))}
      </CommandGroup>
    ),
    actions: actionGroups(emptyQueryActions).map(([group, groupCommands]) => (
      <CommandGroup key={group} heading={group}>
        {groupCommands.map((command) => (
          <CommandItem
            key={command.id}
            value={command.id}
            onSelect={() => onRunCommand(command)}
          >
            <SearchIconSlot>
              <command.palette.icon />
            </SearchIconSlot>
            <span className="truncate">{command.label}</span>
            {commandShortcut(command)}
          </CommandItem>
        ))}
      </CommandGroup>
    )),
    "recent-tracks": (
      <CommandGroup heading="Recent tracks">
        {recentTracks.map((track) =>
          trackRow(track, `recent-track-${track.id}`)
        )}
      </CommandGroup>
    ),
    "recent-sessions": (
      <CommandGroup heading="Recent sessions">
        {recentSessions.map((session) => {
          const meta = [session.daw, session.trackTitle]
            .filter(Boolean)
            .join(" · ");
          return (
            <CommandItem
              key={`recent-session-${session.id}`}
              value={`recent-session-${session.id}`}
              onSelect={() =>
                onSelectRoute({
                  kind: "session",
                  sessionId: session.id,
                  trackId: session.trackId ?? undefined,
                })
              }
            >
              <SearchIconSlot>
                <Disc />
              </SearchIconSlot>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-ink">{session.name}</span>
                {meta && (
                  <span className="block truncate font-mono text-micro text-ink-soft">
                    {meta}
                  </span>
                )}
              </span>
            </CommandItem>
          );
        })}
      </CommandGroup>
    ),
  };

  if (effectiveScope === "collections") {
    const cols = listedRecents?.collections ?? [];
    if (cols.length === 0) {
      return <CommandEmpty>No collections in this project</CommandEmpty>;
    }
    return (
      <CommandGroup heading="Collections">
        {cols.slice(0, SEARCH_LIMIT).map((col) => {
          const count = `${col.trackCount} ${col.trackCount === 1 ? "track" : "tracks"}`;
          const year = col.releaseDate?.slice(0, 4);
          const result: SearchResult = {
            type: "collection",
            id: col.id,
            title: col.title,
            subtitle: year ? `${count} · ${year}` : count,
            projectId: projectId ?? 0,
            matchedField: "title",
            status: col.status ?? null,
            trackCount: col.trackCount,
            image: col.artwork ?? null,
            archived: Boolean(col.archived),
            score: 1,
          };
          const val = searchResultKey(result);
          return (
            <CollectionSearchRow
              key={val}
              value={val}
              result={result}
              onSelect={() => onOpenResult(result)}
              onPlay={
                canPlay
                  ? () =>
                      onPlay({
                        kind: "collection",
                        id: col.id,
                        title: col.title,
                      })
                  : undefined
              }
            />
          );
        })}
      </CommandGroup>
    );
  }

  if (effectiveScope === "tracks") {
    const all = listedRecents?.indexTracks ?? recentTracks;
    if (all.length === 0) {
      return <CommandEmpty>No tracks in this project</CommandEmpty>;
    }
    return (
      <CommandGroup heading="Tracks">
        {all.slice(0, SEARCH_LIMIT).map((track) => {
          const result: SearchResult = {
            type: "track",
            id: track.id,
            title: track.title,
            subtitle: [
              track.artists?.length ? track.artists.join(", ") : null,
              track.collectionTitle,
              track.bpm ? `${track.bpm} BPM` : null,
              track.musicalKey,
            ]
              .filter(Boolean)
              .join(" · "),
            projectId: projectId ?? 0,
            matchedField: "title",
            status: track.status ?? null,
            artists: track.artists,
            bpm: track.bpm ?? null,
            musicalKey: track.musicalKey ?? null,
            image: track.artwork ?? null,
            archived: Boolean(track.archived),
            score: 1,
          };
          const val = searchResultKey(result);
          return (
            <TrackSearchRow
              key={val}
              value={val}
              result={result}
              onSelect={() => onOpenResult(result)}
              onPlay={
                canPlay
                  ? () =>
                      onPlay({
                        kind: "track",
                        id: track.id,
                        title: track.title,
                      })
                  : undefined
              }
            />
          );
        })}
      </CommandGroup>
    );
  }

  if (effectiveScope === "studio") {
    const sessions = listedRecents?.indexSessions ?? recentSessions;
    const repos = listedRecents?.repos ?? [];
    if (sessions.length === 0 && repos.length === 0) {
      return (
        <CommandEmpty>
          Type to search sessions, repos, commits, plugins, or samples
        </CommandEmpty>
      );
    }
    return (
      <CommandGroup heading="Studio">
        {sessions.slice(0, 10).map((session) => {
          const result: SearchResult = {
            type: "session",
            id: session.id,
            title: session.name,
            subtitle: [session.daw, session.trackTitle]
              .filter(Boolean)
              .join(" · "),
            projectId: projectId ?? 0,
            matchedField: "name",
            trackId: session.trackId,
            image: session.artwork ?? null,
            archived: Boolean(session.archived),
            score: 1,
          };
          const val = searchResultKey(result);
          return (
            <StudioSearchRow
              key={val}
              value={val}
              result={result}
              onSelect={() => onOpenResult(result)}
            />
          );
        })}
        {repos.slice(0, 6).map((repo) => {
          const result: SearchResult = {
            type: "repo",
            id: repo.id,
            title: repo.name,
            subtitle: "Repository",
            projectId: projectId ?? 0,
            matchedField: "name",
            image: null,
            archived: false,
            score: 1,
          };
          const val = searchResultKey(result);
          return (
            <StudioSearchRow
              key={val}
              value={val}
              result={result}
              onSelect={() => onOpenResult(result)}
            />
          );
        })}
      </CommandGroup>
    );
  }

  if (effectiveScope === "notes") {
    const notes = recents?.notes ?? [];
    if (notes.length === 0) {
      return <CommandEmpty>Type to search comments or notes</CommandEmpty>;
    }
    return (
      <CommandGroup heading="Notebook">
        {notes.slice(0, 15).map((note) => (
          <NoteSearchRow
            key={`note-${note.id}`}
            value={`note-${note.id}`}
            note={note}
            onSelect={() => onGo(noteHref(note.id))}
          />
        ))}
      </CommandGroup>
    );
  }

  if (effectiveScope === "files") {
    return <CommandEmpty>Type to search this project's files</CommandEmpty>;
  }

  if (effectiveScope === "commands") {
    return (
      <>
        {emptyGroup.typed}
        {emptyGroup.actions}
        {settings.length > 0 && (
          <CommandGroup heading="Settings">
            {settings.slice(0, 12).map((setting) => (
              <SettingSearchRow
                key={settingResultKey(setting)}
                value={settingResultKey(setting)}
                setting={setting}
                onSelect={() => onGo(setting.href)}
              />
            ))}
          </CommandGroup>
        )}
      </>
    );
  }

  const quickJumpGroup = quickJumps.length > 0 && (
    <CommandGroup heading="Quick jump">
      {quickJumps.map((jump) => (
        <CommandItem
          key={`quick-jump-${jump.id}`}
          value={`quick-jump-${jump.id}`}
          onSelect={() => onGo(jump.href)}
        >
          <SearchIconSlot>
            <jump.icon />
          </SearchIconSlot>
          <span className="truncate">{jump.label}</span>
          <CommandShortcut>{jump.hint}</CommandShortcut>
        </CommandItem>
      ))}
    </CommandGroup>
  );

  // Default `all` empty state
  return (
    <>
      {emptyQuery.none && quickJumps.length === 0 && (
        <CommandEmpty>Type to search this project</CommandEmpty>
      )}
      {emptyQuery.groups.map((group) => (
        <Fragment key={group}>
          {group === "actions" && quickJumpGroup}
          {emptyGroup[group]}
        </Fragment>
      ))}
      {!emptyQuery.groups.includes("actions") && quickJumpGroup}
    </>
  );
}
