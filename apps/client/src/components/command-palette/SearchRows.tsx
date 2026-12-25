"use client";

import { RecordSleeve, SearchIconSlot } from "@/components/art/RecordSleeve";
import type {
  PaletteNoteItem,
  PaletteProjectItem,
} from "@/components/command-palette/local-search";
import type { PrefixCommand } from "@/components/command-palette/prefix/types";
import { Highlight } from "@/components/search/Highlight";
import {
  settingResultPlace,
  type SettingResult,
} from "@/components/command-palette/settings-results";
import { ArchivedFlag } from "@/components/track/ArchivedFlag";
import { entityModule } from "@/entities";
import { noteTitle } from "@/lib/utils";
import {
  Disc,
  FileMusic,
  GitBranch,
  GitCommit,
  Message,
  Notebook,
  Play,
  Plug,
  Settings,
  Waveform,
} from "@backshelf/icons";
import type { SearchResult, SearchResultType } from "@workspace/api/api";
import {
  CommandItem,
  CommandItemDetail,
  CommandItemKind,
} from "@workspace/ui/components/command";
import { StatusChip } from "@workspace/ui/components/status-chip";
import { cn } from "@workspace/ui/lib/utils";
import type { ComponentType, ReactNode } from "react";

const STUDIO_ICON: Record<string, ComponentType<{ className?: string }>> = {
  session: Disc,
  repo: GitBranch,
  commit: GitCommit,
  plugin: Plug,
  sample: Waveform,
};

const FIELD_BADGE: Record<string, string> = {
  lyrics: "Lyrics",
  notes: "Notes",
  label: "Label",
  isrc: "ISRC",
  iswc: "ISWC",
  upc: "UPC",
  localFilepath: "Path",
  localPath: "Path",
  machine: "Machine",
};

function capitalise(word: string): string {
  return word.length > 0 ? word[0]!.toUpperCase() + word.slice(1) : word;
}

const NON_ENTITY_KIND_LABEL: Record<
  Exclude<SearchResultType, "collection" | "track" | "session">,
  string
> = {
  repo: "Repo",
  commit: "Commit",
  plugin: "Plugin",
  sample: "Sample",
  comment: "Comment",
  asset: "File",
};

export function searchKindLabel(result: Pick<SearchResult, "type">): string {
  if (
    result.type === "collection" ||
    result.type === "track" ||
    result.type === "session"
  ) {
    return capitalise(entityModule(result.type).nouns.singular);
  }
  return NON_ENTITY_KIND_LABEL[result.type];
}

/**
 * Wraps a playable `CommandItem` with a sibling bare Play button outside the
 * `[role="option"]` element so assistive tech never sees nested interactive
 * controls while pointer, hover, keyboard-selected, and coarse-touch users all
 * get one-click playback.
 */
export function PlayableRow({
  playLabel,
  onPlay,
  children,
}: {
  playLabel: string;
  onPlay?: () => void;
  children: ReactNode;
}) {
  if (!onPlay) return <>{children}</>;

  return (
    <div className="group/search-row relative">
      {children}
      <button
        type="button"
        tabIndex={-1}
        aria-label={playLabel}
        onMouseDown={(event) => event.preventDefault()}
        onClick={(event) => {
          event.stopPropagation();
          onPlay();
        }}
        className={cn(
          "absolute top-1/2 right-2 flex size-7 -translate-y-1/2 cursor-pointer items-center justify-center rounded-sm text-ink-soft motion-ink",
          "hover:text-art focus-visible:text-art focus-visible:outline-hidden",
          "opacity-0 fine:group-hover/search-row:opacity-100 fine:group-has-data-[selected=true]/search-row:opacity-100 coarse:opacity-100",
          "coarse:after:absolute coarse:after:-inset-2"
        )}
      >
        <Play className="size-3.5 fill-current" aria-hidden />
      </button>
    </div>
  );
}

function MatchedSnippet({
  field,
  snippet,
}: {
  field: string;
  snippet: string | undefined;
}) {
  if (!snippet) return null;
  const tag = FIELD_BADGE[field];
  return (
    <span className="mt-0.5 flex min-w-0 items-baseline gap-1.5 text-small text-ink-faint">
      {tag && (
        <span className="shrink-0 font-sub text-micro tracking-[0.08em] text-ink-soft uppercase">
          {tag}
        </span>
      )}
      <span className="truncate">
        <Highlight>{snippet}</Highlight>
      </span>
    </span>
  );
}

export function CollectionSearchRow({
  value,
  result,
  onSelect,
  onPlay,
}: {
  value: string;
  result: SearchResult;
  onSelect: () => void;
  onPlay?: () => void;
}) {
  return (
    <PlayableRow playLabel={`Play ${result.title}`} onPlay={onPlay}>
      <CommandItem
        value={value}
        onSelect={onSelect}
        className={cn(onPlay && "pr-10")}
      >
        <RecordSleeve artwork={result.image} kind="collection" />
        <span className="min-w-0 flex-1">
          <span className="block truncate font-medium text-ink">
            <Highlight>{result.title}</Highlight>
          </span>
          {result.subtitle && (
            <span className="block truncate font-mono text-micro text-ink-soft tabular-nums">
              <Highlight>{result.subtitle}</Highlight>
            </span>
          )}
          <MatchedSnippet
            field={result.matchedField}
            snippet={result.snippet}
          />
        </span>
        {result.status && (
          <StatusChip
            colour={result.status.colourHex}
            percentage={result.status.percentage}
            className="shrink-0"
          >
            {result.status.name}
          </StatusChip>
        )}
      </CommandItem>
    </PlayableRow>
  );
}

export function TrackSearchRow({
  value,
  result,
  onSelect,
  onPlay,
}: {
  value: string;
  result: SearchResult;
  onSelect: () => void;
  onPlay?: () => void;
}) {
  return (
    <PlayableRow playLabel={`Play ${result.title}`} onPlay={onPlay}>
      <CommandItem
        value={value}
        onSelect={onSelect}
        className={cn(onPlay && "pr-10")}
      >
        <RecordSleeve artwork={result.image} kind="track" />
        <span className="min-w-0 flex-1">
          <span className="flex min-w-0 items-center gap-2">
            <span className="truncate font-medium text-ink">
              <Highlight>{result.title}</Highlight>
            </span>
            {result.archived && <ArchivedFlag />}
          </span>
          {result.subtitle && (
            <span className="block truncate font-mono text-micro text-ink-soft tabular-nums">
              <Highlight>{result.subtitle}</Highlight>
            </span>
          )}
          <MatchedSnippet
            field={result.matchedField}
            snippet={result.snippet}
          />
        </span>
        {result.status && (
          <StatusChip
            colour={result.status.colourHex}
            percentage={result.status.percentage}
            className="shrink-0"
          >
            {result.status.name}
          </StatusChip>
        )}
      </CommandItem>
    </PlayableRow>
  );
}

export function StudioSearchRow({
  value,
  result,
  onSelect,
}: {
  value: string;
  result: SearchResult;
  onSelect: () => void;
}) {
  const Icon = STUDIO_ICON[result.type] ?? Disc;
  const kind = searchKindLabel(result);

  return (
    <CommandItem value={value} onSelect={onSelect}>
      <SearchIconSlot warn={Boolean(result.missing)}>
        <Icon />
      </SearchIconSlot>
      <span className="min-w-0 flex-1">
        <span className="flex min-w-0 items-center gap-2">
          <span className="truncate text-ink">
            <Highlight>{result.title}</Highlight>
          </span>
          {result.archived && <ArchivedFlag />}
          {result.missing && (
            <span className="shrink-0 font-sub text-micro tracking-[0.08em] text-warn uppercase">
              Missing
            </span>
          )}
        </span>
        {result.subtitle && (
          <span className="block truncate font-mono text-micro text-ink-soft tabular-nums">
            <Highlight>{result.subtitle}</Highlight>
          </span>
        )}
        <MatchedSnippet field={result.matchedField} snippet={result.snippet} />
      </span>
      <CommandItemKind>{kind}</CommandItemKind>
    </CommandItem>
  );
}

export function CommentSearchRow({
  value,
  result,
  onSelect,
}: {
  value: string;
  result: SearchResult;
  onSelect: () => void;
}) {
  const hasTimecode = result.positionMs != null;

  return (
    <CommandItem value={value} onSelect={onSelect}>
      <SearchIconSlot>
        <Message />
      </SearchIconSlot>
      <span className="min-w-0 flex-1">
        <span className="flex min-w-0 items-center gap-2">
          <span className="truncate text-ink">
            <Highlight>{result.snippet || result.title}</Highlight>
          </span>
          {result.archived && <ArchivedFlag />}
        </span>
        <span className="flex min-w-0 items-center gap-1.5 text-small text-ink-soft">
          <span className="truncate">
            on {result.parentTitle || result.title}
          </span>
          {hasTimecode && (
            <span className="shrink-0 font-mono text-micro text-art tabular-nums">
              @ {result.subtitle}
            </span>
          )}
        </span>
      </span>
      <CommandItemKind>Comment</CommandItemKind>
    </CommandItem>
  );
}

export function NoteSearchRow({
  value,
  note,
  line,
  onSelect,
}: {
  value: string;
  note: PaletteNoteItem;
  /** The line that answers the search, in place of the note's preview. */
  line?: string;
  onSelect: () => void;
}) {
  return (
    <CommandItem value={value} onSelect={onSelect}>
      <SearchIconSlot>
        <Notebook />
      </SearchIconSlot>
      <span className="min-w-0 flex-1">
        <span className="flex min-w-0 items-center gap-2">
          <span className="truncate text-ink">
            <Highlight>{noteTitle(note.title)}</Highlight>
          </span>
          {note.track && (
            <span className="truncate font-mono text-micro text-ink-soft">
              → {note.track.title}
            </span>
          )}
        </span>
        {(line || note.preview) && (
          <CommandItemDetail className="block text-ink-faint">
            <Highlight>{line || note.preview}</Highlight>
          </CommandItemDetail>
        )}
      </span>
      <CommandItemKind>Note</CommandItemKind>
    </CommandItem>
  );
}

export function AssetSearchRow({
  value,
  result,
  onSelect,
}: {
  value: string;
  result: SearchResult;
  onSelect: () => void;
}) {
  return (
    <CommandItem value={value} onSelect={onSelect}>
      <SearchIconSlot>
        <FileMusic />
      </SearchIconSlot>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-ink">{result.title}</span>
        {result.subtitle && (
          <span className="block truncate font-mono text-micro text-ink-soft">
            {result.subtitle}
          </span>
        )}
      </span>
      <CommandItemKind>File</CommandItemKind>
    </CommandItem>
  );
}

export function SettingSearchRow({
  value,
  setting,
  onSelect,
}: {
  value: string;
  setting: SettingResult;
  onSelect: () => void;
}) {
  return (
    <CommandItem value={value} onSelect={onSelect}>
      <SearchIconSlot>
        <Settings />
      </SearchIconSlot>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-ink">{setting.label}</span>
        <CommandItemDetail className="block">
          {settingResultPlace(setting)}
        </CommandItemDetail>
      </span>
      <CommandItemKind>Setting</CommandItemKind>
    </CommandItem>
  );
}

/** A command run by typing its word and an argument; choosing it types the word. */
export function TypedCommandRow({
  command,
  onSelect,
}: {
  command: PrefixCommand;
  onSelect: () => void;
}) {
  return (
    <CommandItem value={`command-${command.id}`} onSelect={onSelect}>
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
  );
}

export function ProjectSearchRow({
  value,
  project,
  onSelect,
}: {
  value: string;
  project: PaletteProjectItem;
  onSelect: () => void;
}) {
  const count = `${project.trackCount} ${project.trackCount === 1 ? "track" : "tracks"}`;
  return (
    <CommandItem value={value} onSelect={onSelect}>
      <RecordSleeve artwork={project.artwork} kind="project" />
      <span className="min-w-0 flex-1">
        <span className="block truncate font-medium text-ink">
          {project.name}
        </span>
        <span className="block truncate font-mono text-micro text-ink-soft tabular-nums">
          {count}
        </span>
      </span>
      <CommandItemKind>Project</CommandItemKind>
    </CommandItem>
  );
}
