"use client";

import { RecordSleeve, SearchIconSlot } from "@/components/art/RecordSleeve";
import type {
  PrefixCommand,
  PrefixRow,
} from "@/components/command-palette/action-context";
import { searchResultKey } from "@/components/command-palette/local-search";
import { searchKindLabel } from "@/components/command-palette/SearchRows";
import type { SearchResult } from "@/components/command-palette/use-search";
import {
  CommandEmpty,
  CommandGroup,
  CommandItem,
  CommandItemDetail,
  CommandItemKind,
} from "@workspace/ui/components/command";

export function PendingCollectionOpView({
  query,
  trimmedQuery,
  collectionPickerResults,
  onPickCollection,
}: {
  query: string;
  trimmedQuery: string;
  collectionPickerResults: readonly SearchResult[];
  onPickCollection: (result: SearchResult) => void;
}) {
  return (
    <>
      {collectionPickerResults.length === 0 && (
        <CommandEmpty>
          {trimmedQuery.length === 0
            ? "Type to find a collection"
            : `No collections matching “${query}”`}
        </CommandEmpty>
      )}
      {collectionPickerResults.length > 0 && (
        <CommandGroup heading="Collections">
          {collectionPickerResults.map((result) => (
            <CommandItem
              key={`collection-op-${result.id}`}
              value={`collection-op-${result.id}`}
              onSelect={() => onPickCollection(result)}
            >
              <RecordSleeve artwork={result.image} kind="collection" />
              <span className="min-w-0 flex-1">
                <span className="block truncate font-medium">
                  {result.title}
                </span>
                {result.subtitle && (
                  <span className="block truncate font-mono text-micro text-ink-soft">
                    {result.subtitle}
                  </span>
                )}
              </span>
            </CommandItem>
          ))}
        </CommandGroup>
      )}
    </>
  );
}

export function TrackToCollectionPickerView({
  verb,
  remainder,
  trackPickerResults,
  onPickTrack,
}: {
  verb: "add" | "move";
  remainder: string;
  trackPickerResults: readonly SearchResult[];
  onPickTrack: (verb: "add" | "move", result: SearchResult) => void;
}) {
  return (
    <>
      {remainder.length === 0 && (
        <CommandEmpty>Type a track to search for…</CommandEmpty>
      )}
      {remainder.length > 0 && trackPickerResults.length === 0 && (
        <CommandEmpty>No tracks matching “{remainder}”</CommandEmpty>
      )}
      {trackPickerResults.length > 0 && (
        <CommandGroup
          heading={verb === "add" ? "Add to collection" : "Move to collection"}
        >
          {trackPickerResults.map((result) => (
            <CommandItem
              key={`track-op-${result.id}`}
              value={`track-op-${result.id}`}
              onSelect={() => onPickTrack(verb, result)}
            >
              <RecordSleeve artwork={result.image} kind="track" />
              <span className="min-w-0 flex-1">
                <span className="block truncate font-medium">
                  {result.title}
                </span>
                {result.subtitle && (
                  <span className="block truncate font-mono text-micro text-ink-soft">
                    {result.subtitle}
                  </span>
                )}
              </span>
            </CommandItem>
          ))}
        </CommandGroup>
      )}
    </>
  );
}

export function PrefixCommandView({
  command,
  remainder,
  results,
  isLoading,
  onRun,
}: {
  command: PrefixCommand;
  remainder: string;
  results: readonly PrefixRow[];
  isLoading: boolean;
  onRun: (command: PrefixCommand, row: PrefixRow) => void;
}) {
  const PrefixIcon = command.icon;

  return (
    <>
      {remainder.length === 0 && (
        <CommandEmpty>{command.hint("…")}</CommandEmpty>
      )}
      {remainder.length > 0 && isLoading && (
        <CommandEmpty>{command.hint(remainder)}</CommandEmpty>
      )}
      {remainder.length > 0 && !isLoading && results.length === 0 && (
        <CommandEmpty>{command.emptyLabel(remainder)}</CommandEmpty>
      )}
      {results.length > 0 && (
        <CommandGroup heading={command.group}>
          {results.map((row) => {
            const val =
              row.kind === "search"
                ? `prefix-${searchResultKey(row.result)}`
                : `prefix-local-${row.id}`;
            return (
              <CommandItem
                key={val}
                value={val}
                onSelect={() => onRun(command, row)}
              >
                {row.kind === "search" &&
                (row.result.type === "track" ||
                  row.result.type === "collection") ? (
                  <RecordSleeve
                    artwork={row.result.image}
                    kind={row.result.type}
                  />
                ) : (
                  <SearchIconSlot>
                    <PrefixIcon />
                  </SearchIconSlot>
                )}
                {row.kind === "search" ? (
                  <>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-medium">
                        {row.result.title}
                      </span>
                      {row.result.subtitle && (
                        <CommandItemDetail className="block font-mono text-micro">
                          {row.result.subtitle}
                        </CommandItemDetail>
                      )}
                    </span>
                    <CommandItemKind>
                      {searchKindLabel(row.result)}
                    </CommandItemKind>
                  </>
                ) : (
                  <span className="min-w-0 flex-1">
                    <span className="block truncate">{row.title}</span>
                    {row.subtitle && (
                      <CommandItemDetail className="block">
                        {row.subtitle}
                      </CommandItemDetail>
                    )}
                  </span>
                )}
              </CommandItem>
            );
          })}
        </CommandGroup>
      )}
    </>
  );
}
