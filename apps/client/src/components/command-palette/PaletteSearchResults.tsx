"use client";

import { SearchIconSlot } from "@/components/art/RecordSleeve";
import type { PrefixCommand } from "@/components/command-palette/action-context";
import {
  SEARCH_SCOPES,
  searchResultKey,
  type PaletteNoteItem,
  type PaletteProjectItem,
  type SearchScopeId,
} from "@/components/command-palette/local-search";
import type {
  PaletteCommand,
  PlayTarget,
} from "@/components/command-palette/palette-types";
import {
  AssetSearchRow,
  CollectionSearchRow,
  CommentSearchRow,
  NoteSearchRow,
  ProjectSearchRow,
  SettingSearchRow,
  StudioSearchRow,
  TrackSearchRow,
} from "@/components/command-palette/SearchRows";
import {
  settingResultKey,
  type SettingResult,
} from "@/components/command-palette/settings-results";
import type { SearchResult } from "@/components/command-palette/use-search";
import type { ListedCommand } from "@/components/commands/types";
import { hrefFromParsedRoute, noteHref } from "@/lib/utils";
import { ArrowRight } from "@backshelf/icons";
import {
  CommandEmpty,
  CommandGroup,
  CommandItem,
  CommandItemDetail,
  CommandItemKind,
} from "@workspace/ui/components/command";
import type { ReactNode } from "react";

type PaletteSearchResultsProps = {
  effectiveScope: SearchScopeId;
  trimmedQuery: string;
  isRemoteLoading: boolean;
  totalVisibleMatches: number;
  collectionHitsCount: number;
  trackHitsCount: number;
  studioHitsCount: number;
  notesAndCommentsCount: number;
  commandsAndSettingsCount: number;
  visibleCollections: readonly SearchResult[];
  visibleTracks: readonly SearchResult[];
  visibleStudio: readonly SearchResult[];
  visibleComments: readonly SearchResult[];
  visibleNotes: readonly { item: PaletteNoteItem }[];
  visibleAssets: readonly SearchResult[];
  visibleActions: readonly PaletteCommand[];
  visibleCandidates: readonly PrefixCommand[];
  visibleSettings: readonly SettingResult[];
  visibleProjects: readonly { item: PaletteProjectItem }[];
  canPlay: boolean;
  commandShortcut: (command: ListedCommand) => ReactNode;
  onSetScope: (scope: SearchScopeId) => void;
  onOpenResult: (result: SearchResult) => void;
  onGo: (href: string) => void;
  onRunCommand: (command: PaletteCommand) => void;
  onPickCandidate: (command: PrefixCommand) => void;
  onPlay: (target: PlayTarget) => void;
};

export function PaletteSearchResults({
  effectiveScope,
  trimmedQuery,
  isRemoteLoading,
  totalVisibleMatches,
  collectionHitsCount,
  trackHitsCount,
  studioHitsCount,
  notesAndCommentsCount,
  commandsAndSettingsCount,
  visibleCollections,
  visibleTracks,
  visibleStudio,
  visibleComments,
  visibleNotes,
  visibleAssets,
  visibleActions,
  visibleCandidates,
  visibleSettings,
  visibleProjects,
  canPlay,
  commandShortcut,
  onSetScope,
  onOpenResult,
  onGo,
  onRunCommand,
  onPickCandidate,
  onPlay,
}: PaletteSearchResultsProps) {
  return (
    <>
      {totalVisibleMatches === 0 && !isRemoteLoading && (
        <CommandEmpty>
          {effectiveScope === "all"
            ? `No results for “${trimmedQuery}”`
            : `No matches in ${SEARCH_SCOPES.find((s) => s.id === effectiveScope)?.label ?? effectiveScope}`}
        </CommandEmpty>
      )}

      {/* 1. Collections */}
      {visibleCollections.length > 0 && (
        <CommandGroup heading="Collections">
          {visibleCollections.map((result) => {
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
                          id: result.id,
                          title: result.title,
                        })
                    : undefined
                }
              />
            );
          })}
          {effectiveScope === "all" &&
            collectionHitsCount > visibleCollections.length && (
              <CommandItem
                value="overflow-collections"
                onSelect={() => onSetScope("collections")}
                className="text-small text-art"
              >
                <ArrowRight className="size-3.5 text-art" />
                <span>Show all {collectionHitsCount} collections</span>
              </CommandItem>
            )}
        </CommandGroup>
      )}

      {/* 2. Tracks */}
      {visibleTracks.length > 0 && (
        <CommandGroup heading="Tracks">
          {visibleTracks.map((result) => {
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
                          id: result.id,
                          title: result.title,
                        })
                    : undefined
                }
              />
            );
          })}
          {effectiveScope === "all" &&
            trackHitsCount > visibleTracks.length && (
              <CommandItem
                value="overflow-tracks"
                onSelect={() => onSetScope("tracks")}
                className="text-small text-art"
              >
                <ArrowRight className="size-3.5 text-art" />
                <span>Show all {trackHitsCount} tracks</span>
              </CommandItem>
            )}
        </CommandGroup>
      )}

      {/* 3. Studio (Sessions, Repos, Commits, Plugins, Samples) */}
      {visibleStudio.length > 0 && (
        <CommandGroup heading="Studio">
          {visibleStudio.map((result) => {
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
          {effectiveScope === "all" &&
            studioHitsCount > visibleStudio.length && (
              <CommandItem
                value="overflow-studio"
                onSelect={() => onSetScope("studio")}
                className="text-small text-art"
              >
                <ArrowRight className="size-3.5 text-art" />
                <span>Show all {studioHitsCount} studio results</span>
              </CommandItem>
            )}
        </CommandGroup>
      )}

      {/* 4. Comments, Notebook & Assets */}
      {(visibleComments.length > 0 ||
        visibleNotes.length > 0 ||
        visibleAssets.length > 0) && (
        <CommandGroup heading="Comments & Notebook">
          {visibleComments.map((result) => {
            const val = searchResultKey(result);
            return (
              <CommentSearchRow
                key={val}
                value={val}
                result={result}
                onSelect={() => onOpenResult(result)}
              />
            );
          })}
          {visibleNotes.map(({ item: note }) => (
            <NoteSearchRow
              key={`note-${note.id}`}
              value={`note-${note.id}`}
              note={note}
              onSelect={() => onGo(noteHref(note.id))}
            />
          ))}
          {visibleAssets.map((result) => {
            const val = searchResultKey(result);
            return (
              <AssetSearchRow
                key={val}
                value={val}
                result={result}
                onSelect={() => onOpenResult(result)}
              />
            );
          })}
          {effectiveScope === "all" &&
            notesAndCommentsCount >
              visibleComments.length +
                visibleNotes.length +
                visibleAssets.length && (
              <CommandItem
                value="overflow-notes"
                onSelect={() => onSetScope("notes")}
                className="text-small text-art"
              >
                <ArrowRight className="size-3.5 text-art" />
                <span>
                  Show all {notesAndCommentsCount} notes &amp; comments
                </span>
              </CommandItem>
            )}
        </CommandGroup>
      )}

      {/* 5. Commands & Settings */}
      {(visibleActions.length > 0 ||
        visibleCandidates.length > 0 ||
        visibleSettings.length > 0) && (
        <CommandGroup heading="Commands & Settings">
          {visibleActions.map((command) => (
            <CommandItem
              key={command.id}
              value={command.id}
              onSelect={() => onRunCommand(command)}
            >
              <SearchIconSlot>
                <command.palette.icon />
              </SearchIconSlot>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-ink">{command.label}</span>
                <CommandItemDetail className="block">
                  {command.group}
                </CommandItemDetail>
              </span>
              {commandShortcut(command)}
            </CommandItem>
          ))}
          {visibleCandidates.map((command) => (
            <CommandItem
              key={`command-${command.id}`}
              value={`command-${command.id}`}
              onSelect={() => onPickCandidate(command)}
            >
              <SearchIconSlot>
                <command.icon />
              </SearchIconSlot>
              <span className="min-w-0 flex-1">
                <span className="block truncate font-mono text-ink">
                  {command.prefix.trim()}…
                </span>
                <CommandItemDetail className="block">
                  {command.description}
                </CommandItemDetail>
              </span>
              <CommandItemKind>Command</CommandItemKind>
            </CommandItem>
          ))}
          {visibleSettings.map((setting) => (
            <SettingSearchRow
              key={settingResultKey(setting)}
              value={settingResultKey(setting)}
              setting={setting}
              onSelect={() => onGo(setting.href)}
            />
          ))}
          {effectiveScope === "all" &&
            commandsAndSettingsCount >
              visibleActions.length +
                visibleCandidates.length +
                visibleSettings.length && (
              <CommandItem
                value="overflow-commands"
                onSelect={() => onSetScope("commands")}
                className="text-small text-art"
              >
                <ArrowRight className="size-3.5 text-art" />
                <span>
                  Show all {commandsAndSettingsCount} commands &amp; settings
                </span>
              </CommandItem>
            )}
        </CommandGroup>
      )}

      {/* 6. Switch project */}
      {visibleProjects.length > 0 && (
        <CommandGroup heading="Switch project">
          {visibleProjects.map(({ item: project }) => (
            <ProjectSearchRow
              key={`project-${project.id}`}
              value={`project-${project.id}`}
              project={project}
              onSelect={() =>
                onGo(hrefFromParsedRoute({ kind: "project" }, project.id))
              }
            />
          ))}
        </CommandGroup>
      )}
    </>
  );
}
