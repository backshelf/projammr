"use client";
import { RecordSleeve, SearchIconSlot } from "@/components/art/RecordSleeve";
import type {
  PrefixCommand,
  PrefixRow,
} from "@/components/command-palette/action-context";
import {
  matchActions,
  matchPrefixCommand,
  PREFIX_COMMANDS,
  resultHref,
} from "@/components/command-palette/action-context";
import { useCommandPalette } from "@/components/command-palette/command-palette-context";
import { emptyQueryGroups } from "@/components/command-palette/empty-groups";
import {
  ALL_GROUP_CAP,
  isStudioType,
  mergeProjectResults,
  SEARCH_SCOPES,
  scopeServerTypes,
  searchLocalIndex,
  searchResultKey,
  sortStudioResults,
  type PaletteRecents,
  type SearchScopeId,
} from "@/components/command-palette/local-search";
import {
  AssetSearchRow,
  CollectionSearchRow,
  CommentSearchRow,
  NoteSearchRow,
  PlayableRow,
  ProjectSearchRow,
  searchKindLabel,
  SettingSearchRow,
  StudioSearchRow,
  TrackSearchRow,
} from "@/components/command-palette/SearchRows";
import {
  SearchScopeBar,
  type ScopeCounts,
} from "@/components/command-palette/SearchScopeBar";
import {
  matchScoredSettingResults,
  type SettingResult,
} from "@/components/command-palette/settings-results";
import { shouldRenderPalette } from "@/components/command-palette/should-render-palette";
import { tabQuickJumps } from "@/components/command-palette/tab-shortcuts";
import {
  prefixCandidates,
  usePrefixCommandResults,
} from "@/components/command-palette/use-prefix-command";
import type { SearchResult } from "@/components/command-palette/use-search";
import { useSearch } from "@/components/command-palette/use-search";
import { removeTrackFromCollection } from "@/actions/collections";
import {
  matchCollectionOpPrefix,
  type PendingCollectionOp,
  planCollectionOp,
} from "@/components/command-palette/collection-op";
import {
  useActionContext,
  useCommands,
  useRunCommand,
} from "@/components/commands/provider";
import type { ListedCommand } from "@/components/commands/types";
import { comboLabel } from "@/components/hotkeys/combo-format";
import {
  collectionToPlayable,
  trackToPlayable,
} from "@/components/music-player/play-track";
import { useTrackStudioActions } from "@/components/track/track-studio-bridge";
import { linkTracksToCollection } from "@/entities/mutations";
import { useCurrentRoute } from "@/hooks/use-current-route";
import { useMutate } from "@/hooks/use-mutate";
import { useShellPolicy } from "@/lib/policies/provider";
import type { PaletteEmptyGroup } from "@/lib/policies/shell";
import { type ParsedRoute } from "@/lib/route-parser";
import { hrefFromParsedRoute, noteHref } from "@/lib/utils";
import { ArrowRight, Disc, ExternalLink, X } from "@backshelf/icons";
import { isActionError } from "@workspace/api/lib/action-result";
import {
  Command,
  CommandDialog,
  CommandEmpty,
  CommandFooter,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandItemDetail,
  CommandItemKind,
  CommandList,
  CommandShortcut,
} from "@workspace/ui/components/command";
import { useIsApplePlatform } from "@workspace/ui/hooks/use-apple-platform";
import { useIsMobile } from "@workspace/ui/hooks/use-mobile";
import { useRouter } from "next/navigation";
import {
  Fragment,
  type KeyboardEvent,
  type ReactNode,
  useCallback,
  useEffect,
  useMemo,
  useState,
} from "react";
import { toast } from "sonner";

export type { PaletteRecents };

const NO_SETTINGS: readonly SettingResult[] = [];
const SEARCH_LIMIT = 50;

/** A command that shows in the palette: the `hidden` ones a query still finds. */
type PaletteCommand = ListedCommand & {
  palette: NonNullable<ListedCommand["palette"]>;
};

function isPaletteCommand(command: ListedCommand): command is PaletteCommand {
  return command.palette !== undefined;
}

/** Palette commands grouped by their `group` field, in first-seen order. */
function actionGroups<T extends { group: string }>(
  items: readonly T[]
): [string, T[]][] {
  const groups = new Map<string, T[]>();
  for (const item of items) {
    const existing = groups.get(item.group);
    if (existing) existing.push(item);
    else groups.set(item.group, [item]);
  }
  return [...groups.entries()];
}

function isImeComposing(event: KeyboardEvent): boolean {
  return event.nativeEvent.isComposing || event.keyCode === 229;
}

type PlayTarget =
  | { kind: "track"; id: number; title: string }
  | { kind: "collection"; id: number; title: string };

export function CommandPalette({
  recents,
  settings = NO_SETTINGS,
}: {
  recents?: PaletteRecents;
  /** Every setting the caller can open in the settings hub. */
  settings?: readonly SettingResult[];
}) {
  const { open, setOpen, initialQuery } = useCommandPalette();
  const [query, setQuery] = useState(initialQuery);
  const [scope, setScope] = useState<SearchScopeId>("all");
  const [selectedValue, setSelectedValue] = useState("");
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setQuery(initialQuery);
      setScope("all");
      setSelectedValue("");
    }
  }
  const [pendingOp, setPendingOp] = useState<PendingCollectionOp | null>(null);
  const router = useRouter();
  const mutate = useMutate();
  const current = useCurrentRoute();
  const apple = useIsApplePlatform();
  const isMobile = useIsMobile();
  const { dockTabs, paletteAliases, paletteEmptyGroups } = useShellPolicy();

  const actionContext = useActionContext();
  const commands = useCommands();
  const runCommand = useRunCommand();
  const trackStudio = useTrackStudioActions();

  const projectId = actionContext.projectId ?? undefined;
  const route: ParsedRoute = actionContext.route;

  // Outside a project, non-project scopes only include All, Notes & Comments, Commands & Settings.
  const effectiveScope: SearchScopeId =
    projectId === undefined &&
    (scope === "collections" || scope === "tracks" || scope === "studio")
      ? "all"
      : scope;

  const scopedCollectionId =
    "collectionId" in route ? route.collectionId : undefined;
  const trackToCollectionMatch = pendingOp
    ? null
    : matchCollectionOpPrefix(query, {
        canMove: scopedCollectionId != null,
      });
  const prefixMatch = trackToCollectionMatch
    ? null
    : matchPrefixCommand(PREFIX_COMMANDS, query, paletteAliases);

  const inSubMode =
    pendingOp !== null ||
    trackToCollectionMatch !== null ||
    prefixMatch !== null;

  const serverTypes = useMemo(
    () => scopeServerTypes(effectiveScope),
    [effectiveScope]
  );

  const {
    results: remoteResults,
    isLoading: isRemoteLoading,
    hasError: hasRemoteError,
  } = useSearch(projectId, query, {
    types: serverTypes,
    limit: SEARCH_LIMIT,
    enabled: !inSubMode,
  });

  const { results: trackPickerResults } = useSearch(
    projectId,
    trackToCollectionMatch?.remainder ?? "",
    { types: ["track"], enabled: trackToCollectionMatch !== null }
  );

  const { results: collectionPickerResults } = useSearch(projectId, query, {
    types: ["collection"],
    enabled: pendingOp !== null,
  });

  const projectRecents =
    projectId !== undefined && recents?.projectId === projectId
      ? recents
      : undefined;
  const listedRecents = current ? recents : projectRecents;
  const recentCollections = useMemo(
    () =>
      projectId !== undefined
        ? (listedRecents?.collections ?? []).slice(0, 4)
        : [],
    [projectId, listedRecents]
  );
  const recentTracks = useMemo(
    () => (projectId !== undefined ? (listedRecents?.tracks ?? []) : []),
    [projectId, listedRecents]
  );
  const recentSessions = useMemo(
    () => (projectId !== undefined ? (listedRecents?.sessions ?? []) : []),
    [projectId, listedRecents]
  );

  const onOpenChange = useCallback(
    (next: boolean) => {
      setOpen(next);
      setQuery("");
      setScope("all");
      setPendingOp(null);
      setSelectedValue("");
    },
    [setOpen]
  );

  const { results: prefixResults, isLoading: isPrefixLoading } =
    usePrefixCommandResults(
      prefixMatch?.command ?? null,
      prefixMatch?.remainder ?? "",
      actionContext
    );
  const { activeMatch: activePrefixMatch, candidates: commandCandidates } =
    prefixCandidates(prefixMatch, query, actionContext);

  const trackCommands: PaletteCommand[] = useMemo(
    () =>
      route.kind === "track" && trackStudio
        ? [
            {
              id: "inspect-daw-history",
              label: "Inspect DAW & history",
              group: "Track" as const,
              keys: ["w"],
              alsoIn: [],
              available: true,
              run: () => trackStudio.openStudio(),
              palette: { icon: Disc, hidden: false },
            },
            ...(trackStudio.openInDaw
              ? [
                  {
                    id: "open-in-daw",
                    label: "Open in DAW",
                    group: "Track" as const,
                    keys: [],
                    alsoIn: [],
                    available: true,
                    run: () => trackStudio.openInDaw?.(),
                    palette: { icon: ExternalLink, hidden: false },
                  },
                ]
              : []),
          ]
        : [],
    [route.kind, trackStudio]
  );

  const paletteCommands = useMemo(
    () => [
      ...commands
        .filter(isPaletteCommand)
        .filter((command) => command.available),
      ...trackCommands,
    ],
    [commands, trackCommands]
  );

  const trimmedQuery = query.trim();

  // 0ms local search merged seamlessly with deep server results.
  const localHits = useMemo(
    () => searchLocalIndex(recents, projectId, trimmedQuery),
    [recents, projectId, trimmedQuery]
  );
  const mergedResults = useMemo(
    () => mergeProjectResults(localHits.projectResults, remoteResults),
    [localHits.projectResults, remoteResults]
  );

  const collectionHits = useMemo(
    () => mergedResults.filter((r) => r.type === "collection"),
    [mergedResults]
  );
  const trackHits = useMemo(
    () => mergedResults.filter((r) => r.type === "track"),
    [mergedResults]
  );
  const studioHits = useMemo(
    () => sortStudioResults(mergedResults.filter((r) => isStudioType(r.type))),
    [mergedResults]
  );
  const commentHits = useMemo(
    () => mergedResults.filter((r) => r.type === "comment"),
    [mergedResults]
  );
  const assetHits = useMemo(
    () => mergedResults.filter((r) => r.type === "asset"),
    [mergedResults]
  );
  const noteHits = localHits.notes;
  const projectHits = localHits.projects;

  const matchedActions = useMemo(
    () => matchActions(paletteCommands, trimmedQuery),
    [paletteCommands, trimmedQuery]
  );
  const scoredSettings = useMemo(
    () => matchScoredSettingResults(settings, trimmedQuery),
    [settings, trimmedQuery]
  );

  // In `All` scope, drop weak description-only settings on short queries when
  // catalogue/studio results already matched so prose hits never clutter music searches.
  const hasCatalogueHits =
    collectionHits.length > 0 || trackHits.length > 0 || studioHits.length > 0;
  const matchedSettings = useMemo(() => {
    const filtered =
      effectiveScope === "all" && trimmedQuery.length < 4 && hasCatalogueHits
        ? scoredSettings.filter((s) => s.strong)
        : scoredSettings;
    return filtered.map((s) => s.entry);
  }, [effectiveScope, trimmedQuery.length, hasCatalogueHits, scoredSettings]);

  const notesAndCommentsCount =
    commentHits.length + noteHits.length + assetHits.length;
  const commandsAndSettingsCount =
    matchedActions.length + commandCandidates.length + matchedSettings.length;

  const scopeCounts: ScopeCounts = useMemo(
    () => ({
      collections: collectionHits.length,
      tracks: trackHits.length,
      studio: studioHits.length,
      notes: notesAndCommentsCount,
      commands: commandsAndSettingsCount,
    }),
    [
      collectionHits.length,
      trackHits.length,
      studioHits.length,
      notesAndCommentsCount,
      commandsAndSettingsCount,
    ]
  );

  // Determine which groups render in the active scope, and cap each group in `All`.
  const cap = effectiveScope === "all" ? ALL_GROUP_CAP : SEARCH_LIMIT;
  const showCollections =
    effectiveScope === "all" || effectiveScope === "collections";
  const showTracks = effectiveScope === "all" || effectiveScope === "tracks";
  const showStudio = effectiveScope === "all" || effectiveScope === "studio";
  const showNotes = effectiveScope === "all" || effectiveScope === "notes";
  const showCommands =
    effectiveScope === "all" || effectiveScope === "commands";
  const showProjects = effectiveScope === "all";

  const visibleCollections = useMemo(
    () => (showCollections ? collectionHits.slice(0, cap) : []),
    [showCollections, collectionHits, cap]
  );
  const visibleTracks = useMemo(
    () => (showTracks ? trackHits.slice(0, cap) : []),
    [showTracks, trackHits, cap]
  );
  const visibleStudio = showStudio ? studioHits.slice(0, cap) : [];

  // Combine Comments + Notes + Assets under one capped "Comments & Notebook" section.
  const visibleComments = showNotes ? commentHits.slice(0, cap) : [];
  const remainingNotesSlots = showNotes
    ? Math.max(0, cap - visibleComments.length)
    : 0;
  const visibleNotes = showNotes ? noteHits.slice(0, remainingNotesSlots) : [];
  const remainingAssetSlots = showNotes
    ? Math.max(0, remainingNotesSlots - visibleNotes.length)
    : 0;
  const visibleAssets = showNotes
    ? assetHits.slice(0, remainingAssetSlots)
    : [];

  // Combine Actions + Prefix candidates + Settings under "Commands & Settings".
  const visibleActions = showCommands
    ? matchedActions.slice(0, effectiveScope === "all" ? 3 : SEARCH_LIMIT)
    : [];
  const visibleCandidates = showCommands
    ? commandCandidates.slice(0, effectiveScope === "all" ? 2 : SEARCH_LIMIT)
    : [];
  const remainingSettingSlots =
    effectiveScope === "all"
      ? Math.max(2, cap - visibleActions.length - visibleCandidates.length)
      : SEARCH_LIMIT;
  const visibleSettings = showCommands
    ? matchedSettings.slice(0, remainingSettingSlots)
    : [];

  const visibleProjects = showProjects ? projectHits.slice(0, 4) : [];

  const totalVisibleMatches =
    visibleCollections.length +
    visibleTracks.length +
    visibleStudio.length +
    visibleComments.length +
    visibleNotes.length +
    visibleAssets.length +
    visibleActions.length +
    visibleCandidates.length +
    visibleSettings.length +
    visibleProjects.length;

  // Map every playable row's `cmdk` item value to its play target for `⌘↵`.
  const playTargetByValue = useMemo(() => {
    const map = new Map<string, PlayTarget>();
    for (const col of recentCollections) {
      map.set(`recent-collection-${col.id}`, {
        kind: "collection",
        id: col.id,
        title: col.title,
      });
    }
    for (const track of recentTracks) {
      map.set(`recent-track-${track.id}`, {
        kind: "track",
        id: track.id,
        title: track.title,
      });
    }
    for (const col of visibleCollections) {
      map.set(searchResultKey(col), {
        kind: "collection",
        id: col.id,
        title: col.title,
      });
    }
    for (const track of visibleTracks) {
      map.set(searchResultKey(track), {
        kind: "track",
        id: track.id,
        title: track.title,
      });
    }
    return map;
  }, [recentCollections, recentTracks, visibleCollections, visibleTracks]);

  const canPlay = Boolean(
    actionContext.playback && actionContext.playerActions
  );

  const playTarget = useCallback(
    async (target: PlayTarget) => {
      if (!actionContext.playback || !actionContext.playerActions) return;
      onOpenChange(false);
      const items =
        target.kind === "track"
          ? await trackToPlayable(
              target.id,
              actionContext.playback,
              target.title
            )
          : await collectionToPlayable(
              target.id,
              actionContext.playback.versionToPlay
            );
      if (items && items.length > 0) {
        actionContext.playerActions.playNow(items);
      }
    },
    [actionContext.playback, actionContext.playerActions, onOpenChange]
  );

  // Debounced polite live-region announcement for settled result counts.
  const [liveStatus, setLiveStatus] = useState("");
  const liveRegionActive = open && trimmedQuery.length > 0 && !inSubMode;
  useEffect(() => {
    if (!liveRegionActive) return;
    const timer = setTimeout(() => {
      if (isRemoteLoading && totalVisibleMatches === 0) return;
      setLiveStatus(
        totalVisibleMatches === 0
          ? `No results for ${trimmedQuery}`
          : `${totalVisibleMatches} ${totalVisibleMatches === 1 ? "result" : "results"}`
      );
    }, 250);
    return () => clearTimeout(timer);
  }, [liveRegionActive, trimmedQuery, isRemoteLoading, totalVisibleMatches]);
  const displayedLiveStatus = liveRegionActive ? liveStatus : "";

  if (!shouldRenderPalette(current?.projectId, route)) return null;

  function go(href: string) {
    onOpenChange(false);
    router.push(href);
  }

  function select(target: ParsedRoute) {
    if (projectId === undefined) return;
    go(hrefFromParsedRoute(target, projectId));
  }

  function openResult(result: SearchResult) {
    if (projectId === undefined) return;
    go(resultHref(result, projectId));
  }

  const quickJumps = isMobile
    ? tabQuickJumps(dockTabs, {
        projectId: actionContext.projectId,
        route: current?.route ?? null,
        pathname: actionContext.pathname,
        canEdit: listedRecents?.canEdit ?? false,
      })
    : [];
  const quickJumpByCommandId = new Map(
    quickJumps.flatMap((jump) =>
      jump.commandId ? [[jump.commandId, jump] as const] : []
    )
  );

  function commandShortcut(command: ListedCommand) {
    if (isMobile) {
      const jump = quickJumpByCommandId.get(command.id);
      return jump ? <CommandShortcut>{jump.hint}</CommandShortcut> : null;
    }
    const combo = command.keys[0];
    return combo ? (
      <CommandShortcut>{comboLabel(combo, apple)}</CommandShortcut>
    ) : null;
  }

  function runPrefixCommand(command: PrefixCommand, row: PrefixRow) {
    onOpenChange(false);
    void command.run(row, actionContext);
  }

  const PrefixIcon = prefixMatch?.command.icon;

  function runCommandRow(command: PaletteCommand) {
    onOpenChange(false);
    runCommand(command.id);
  }

  function pickTrackForCollectionOp(
    verb: "add" | "move",
    result: SearchResult
  ) {
    setPendingOp({
      verb,
      trackId: result.id,
      trackTitle: result.title,
      fromCollectionId: verb === "move" ? scopedCollectionId : undefined,
    });
    setQuery("");
  }

  async function pickCollectionForOp(result: SearchResult) {
    if (!pendingOp) return;
    onOpenChange(false);
    const steps = planCollectionOp(pendingOp, result.id);
    if (!steps) {
      toast(`“${pendingOp.trackTitle}” is already in ${result.title}`);
      return;
    }
    for (const step of steps) {
      const outcome =
        step.kind === "remove"
          ? await removeTrackFromCollection(step.collectionId, step.trackId)
          : await mutate(
              linkTracksToCollection(step.collectionId, [step.trackId])
            );
      if (isActionError(outcome)) {
        toast.error(outcome.error);
        break;
      }
    }
  }

  function pickCommandCandidate(command: PrefixCommand) {
    setQuery(command.prefix);
  }

  function cycleScope(direction: 1 | -1) {
    const scopes =
      projectId !== undefined
        ? SEARCH_SCOPES
        : SEARCH_SCOPES.filter(
            (s) => s.id === "all" || s.id === "notes" || s.id === "commands"
          );
    const currentIndex = scopes.findIndex((s) => s.id === effectiveScope);
    const nextIndex =
      (currentIndex + direction + scopes.length) % scopes.length;
    setScope(scopes[nextIndex]!.id);
  }

  function handleInputKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (isImeComposing(event)) return;

    if (event.key === "Backspace" && query.length === 0 && pendingOp) {
      setPendingOp(null);
      return;
    }

    if (event.key === "Tab" && !inSubMode) {
      event.preventDefault();
      cycleScope(event.shiftKey ? -1 : 1);
      return;
    }

    if (event.key === "Escape") {
      if (pendingOp) {
        event.preventDefault();
        event.stopPropagation();
        event.nativeEvent.stopImmediatePropagation();
        setPendingOp(null);
        return;
      }
      if (effectiveScope !== "all") {
        event.preventDefault();
        event.stopPropagation();
        event.nativeEvent.stopImmediatePropagation();
        setScope("all");
        return;
      }
    }

    if (
      event.key === "Enter" &&
      (event.metaKey || event.ctrlKey) &&
      !inSubMode &&
      canPlay
    ) {
      const target = playTargetByValue.get(selectedValue);
      if (target) {
        event.preventDefault();
        void playTarget(target);
      }
    }
  }

  const emptyQueryActions = paletteCommands.filter(
    (command) => !command.palette.hidden
  );
  const emptyQuery = emptyQueryGroups(paletteEmptyGroups, {
    actions: emptyQueryActions.length,
    "recent-tracks": recentTracks.length,
    "recent-sessions": recentSessions.length,
  });

  const emptyGroup: Record<PaletteEmptyGroup, ReactNode> = {
    actions: actionGroups(emptyQueryActions).map(([group, groupCommands]) => (
      <CommandGroup key={group} heading={group}>
        {groupCommands.map((command) => (
          <CommandItem
            key={command.id}
            value={command.id}
            onSelect={() => runCommandRow(command)}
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
        {recentTracks.map((track) => {
          const itemValue = `recent-track-${track.id}`;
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
                      void playTarget({
                        kind: "track",
                        id: track.id,
                        title: track.title,
                      })
                  : undefined
              }
            >
              <CommandItem
                value={itemValue}
                onSelect={() => select({ kind: "track", trackId: track.id })}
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
        })}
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
                select({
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

  // When a non-all scope is selected with an empty query, show matching items from the local index directly.
  const renderEmptyQueryForScope = () => {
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
              archived: false,
              score: 1,
            };
            const val = searchResultKey(result);
            return (
              <CollectionSearchRow
                key={val}
                value={val}
                result={result}
                onSelect={() => openResult(result)}
                onPlay={
                  canPlay
                    ? () =>
                        void playTarget({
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
                onSelect={() => openResult(result)}
                onPlay={
                  canPlay
                    ? () =>
                        void playTarget({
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
                onSelect={() => openResult(result)}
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
                onSelect={() => openResult(result)}
              />
            );
          })}
        </CommandGroup>
      );
    }

    if (effectiveScope === "notes") {
      const notes = recents?.notes ?? [];
      if (notes.length === 0) {
        return (
          <CommandEmpty>Type to search comments, notes, or assets</CommandEmpty>
        );
      }
      return (
        <CommandGroup heading="Notebook">
          {notes.slice(0, 15).map((note) => (
            <NoteSearchRow
              key={`note-${note.id}`}
              value={`note-${note.id}`}
              note={note}
              onSelect={() => go(noteHref(note.id))}
            />
          ))}
        </CommandGroup>
      );
    }

    if (effectiveScope === "commands") {
      return (
        <>
          {emptyGroup.actions}
          {settings.length > 0 && (
            <CommandGroup heading="Settings">
              {settings.slice(0, 12).map((setting) => (
                <SettingSearchRow
                  key={`setting-${setting.key}`}
                  value={`setting-${setting.key}`}
                  setting={setting}
                  onSelect={() => go(setting.href)}
                />
              ))}
            </CommandGroup>
          )}
        </>
      );
    }

    // Default `all` empty state
    return (
      <>
        {emptyQuery.none &&
          quickJumps.length === 0 &&
          recentCollections.length === 0 && (
            <CommandEmpty>Type to search this project</CommandEmpty>
          )}
        {quickJumps.length > 0 && (
          <CommandGroup heading="Quick jump">
            {quickJumps.map((jump) => (
              <CommandItem
                key={`quick-jump-${jump.id}`}
                value={`quick-jump-${jump.id}`}
                onSelect={() => go(jump.href)}
              >
                <SearchIconSlot>
                  <jump.icon />
                </SearchIconSlot>
                <span className="truncate">{jump.label}</span>
                <CommandShortcut>{jump.hint}</CommandShortcut>
              </CommandItem>
            ))}
          </CommandGroup>
        )}
        {recentCollections.length > 0 && (
          <CommandGroup heading="Collections">
            {recentCollections.map((col) => {
              const itemValue = `recent-collection-${col.id}`;
              const count = `${col.trackCount} ${col.trackCount === 1 ? "track" : "tracks"}`;
              return (
                <PlayableRow
                  key={itemValue}
                  playLabel={`Play ${col.title}`}
                  onPlay={
                    canPlay
                      ? () =>
                          void playTarget({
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
                      select({ kind: "collection", collectionId: col.id })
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
            })}
          </CommandGroup>
        )}
        {emptyQuery.groups.map((group) => (
          <Fragment key={group}>{emptyGroup[group]}</Fragment>
        ))}
      </>
    );
  };

  const highlightedPlayable = playTargetByValue.has(selectedValue);

  return (
    <CommandDialog open={open} onOpenChange={onOpenChange}>
      <Command
        shouldFilter={false}
        value={selectedValue}
        onValueChange={setSelectedValue}
      >
        <CommandInput
          placeholder={
            pendingOp
              ? `${pendingOp.verb === "add" ? "Add" : "Move"} “${pendingOp.trackTitle}” to which collection…`
              : projectId === undefined
                ? "Search notes, projects, settings…"
                : isMobile
                  ? "Search project, notes, commands…"
                  : "Search collections, tracks, studio, notes, or commands…"
          }
          value={query}
          onValueChange={setQuery}
          onKeyDown={handleInputKeyDown}
          trailing={
            <>
              {isRemoteLoading && trimmedQuery.length > 0 && !inSubMode && (
                <span
                  aria-hidden
                  className="size-1.5 rounded-full bg-art motion-safe:animate-pulse"
                />
              )}
              {query.length > 0 && (
                <button
                  type="button"
                  aria-label="Clear search"
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => setQuery("")}
                  className="flex size-6 cursor-pointer items-center justify-center rounded-sm text-ink-faint motion-ink hover:text-ink phone:h-8 phone:w-auto phone:px-1.5 coarse:min-h-8"
                >
                  <X className="size-3.5 phone:hidden" aria-hidden />
                  <span className="text-caption hidden font-medium phone:inline">
                    Clear
                  </span>
                </button>
              )}
            </>
          }
        />

        {!inSubMode && (
          <SearchScopeBar
            activeScope={effectiveScope}
            onSelect={setScope}
            counts={scopeCounts}
            showCounts={trimmedQuery.length > 0}
            projectScoped={projectId !== undefined}
          />
        )}

        <span role="status" aria-live="polite" className="sr-only">
          {displayedLiveStatus}
        </span>

        <CommandList aria-busy={isRemoteLoading && trimmedQuery.length > 0}>
          {pendingOp ? (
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
                      onSelect={() => pickCollectionForOp(result)}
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
          ) : trackToCollectionMatch ? (
            <>
              {trackToCollectionMatch.remainder.length === 0 && (
                <CommandEmpty>Type a track to search for…</CommandEmpty>
              )}
              {trackToCollectionMatch.remainder.length > 0 &&
                trackPickerResults.length === 0 && (
                  <CommandEmpty>
                    No tracks matching “{trackToCollectionMatch.remainder}”
                  </CommandEmpty>
                )}
              {trackPickerResults.length > 0 && (
                <CommandGroup
                  heading={
                    trackToCollectionMatch.verb === "add"
                      ? "Add to collection"
                      : "Move to collection"
                  }
                >
                  {trackPickerResults.map((result) => (
                    <CommandItem
                      key={`track-op-${result.id}`}
                      value={`track-op-${result.id}`}
                      onSelect={() =>
                        pickTrackForCollectionOp(
                          trackToCollectionMatch.verb,
                          result
                        )
                      }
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
          ) : trimmedQuery.length === 0 ? (
            renderEmptyQueryForScope()
          ) : activePrefixMatch ? (
            <>
              {activePrefixMatch.remainder.length === 0 && (
                <CommandEmpty>
                  {activePrefixMatch.command.hint("…")}
                </CommandEmpty>
              )}
              {activePrefixMatch.remainder.length > 0 && isPrefixLoading && (
                <CommandEmpty>
                  {activePrefixMatch.command.hint(activePrefixMatch.remainder)}
                </CommandEmpty>
              )}
              {activePrefixMatch.remainder.length > 0 &&
                !isPrefixLoading &&
                prefixResults.length === 0 && (
                  <CommandEmpty>
                    {activePrefixMatch.command.emptyLabel(
                      activePrefixMatch.remainder
                    )}
                  </CommandEmpty>
                )}
              {prefixResults.length > 0 && (
                <CommandGroup heading={activePrefixMatch.command.group}>
                  {prefixResults.map((row) => (
                    <CommandItem
                      key={
                        row.kind === "search"
                          ? `prefix-${searchResultKey(row.result)}`
                          : `prefix-local-${row.id}`
                      }
                      value={
                        row.kind === "search"
                          ? `prefix-${searchResultKey(row.result)}`
                          : `prefix-local-${row.id}`
                      }
                      onSelect={() =>
                        runPrefixCommand(activePrefixMatch.command, row)
                      }
                    >
                      {row.kind === "search" &&
                      (row.result.type === "track" ||
                        row.result.type === "collection") ? (
                        <RecordSleeve
                          artwork={row.result.image}
                          kind={row.result.type}
                        />
                      ) : (
                        PrefixIcon && (
                          <SearchIconSlot>
                            <PrefixIcon />
                          </SearchIconSlot>
                        )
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
                  ))}
                </CommandGroup>
              )}
            </>
          ) : (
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
                        onSelect={() => openResult(result)}
                        onPlay={
                          canPlay
                            ? () =>
                                void playTarget({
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
                    collectionHits.length > visibleCollections.length && (
                      <CommandItem
                        value="overflow-collections"
                        onSelect={() => setScope("collections")}
                        className="text-small text-art"
                      >
                        <ArrowRight className="size-3.5 text-art" />
                        <span>
                          Show all {collectionHits.length} collections
                        </span>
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
                        onSelect={() => openResult(result)}
                        onPlay={
                          canPlay
                            ? () =>
                                void playTarget({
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
                    trackHits.length > visibleTracks.length && (
                      <CommandItem
                        value="overflow-tracks"
                        onSelect={() => setScope("tracks")}
                        className="text-small text-art"
                      >
                        <ArrowRight className="size-3.5 text-art" />
                        <span>Show all {trackHits.length} tracks</span>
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
                        onSelect={() => openResult(result)}
                      />
                    );
                  })}
                  {effectiveScope === "all" &&
                    studioHits.length > visibleStudio.length && (
                      <CommandItem
                        value="overflow-studio"
                        onSelect={() => setScope("studio")}
                        className="text-small text-art"
                      >
                        <ArrowRight className="size-3.5 text-art" />
                        <span>Show all {studioHits.length} studio results</span>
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
                        onSelect={() => openResult(result)}
                      />
                    );
                  })}
                  {visibleNotes.map(({ item: note }) => (
                    <NoteSearchRow
                      key={`note-${note.id}`}
                      value={`note-${note.id}`}
                      note={note}
                      onSelect={() => go(noteHref(note.id))}
                    />
                  ))}
                  {visibleAssets.map((result) => {
                    const val = searchResultKey(result);
                    return (
                      <AssetSearchRow
                        key={val}
                        value={val}
                        result={result}
                        onSelect={() => openResult(result)}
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
                        onSelect={() => setScope("notes")}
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
                      onSelect={() => runCommandRow(command)}
                    >
                      <SearchIconSlot>
                        <command.palette.icon />
                      </SearchIconSlot>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-ink">
                          {command.label}
                        </span>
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
                      onSelect={() => pickCommandCandidate(command)}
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
                      key={`setting-${setting.key}`}
                      value={`setting-${setting.key}`}
                      setting={setting}
                      onSelect={() => go(setting.href)}
                    />
                  ))}
                  {effectiveScope === "all" &&
                    commandsAndSettingsCount >
                      visibleActions.length +
                        visibleCandidates.length +
                        visibleSettings.length && (
                      <CommandItem
                        value="overflow-commands"
                        onSelect={() => setScope("commands")}
                        className="text-small text-art"
                      >
                        <ArrowRight className="size-3.5 text-art" />
                        <span>
                          Show all {commandsAndSettingsCount} commands &amp;
                          settings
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
                        go(hrefFromParsedRoute({ kind: "project" }, project.id))
                      }
                    />
                  ))}
                </CommandGroup>
              )}
            </>
          )}
        </CommandList>

        <CommandFooter>
          <span className="flex items-center gap-3">
            <span>
              <kbd className="font-sub text-ink-soft">↑↓</kbd> Move
            </span>
            <span>
              <kbd className="font-sub text-ink-soft">↵</kbd> Open
            </span>
            {canPlay && (
              <span className={highlightedPlayable ? "text-ink" : undefined}>
                <kbd className="font-sub text-ink-soft">
                  {apple ? "⌘↵" : "Ctrl↵"}
                </kbd>{" "}
                Play
              </span>
            )}
            {!inSubMode && (
              <span>
                <kbd className="font-sub text-ink-soft">Tab</kbd> Scope
              </span>
            )}
          </span>
          <span>
            {hasRemoteError && trimmedQuery.length > 0 ? (
              <span className="text-warn">Offline · showing cached items</span>
            ) : (
              <>
                <kbd className="font-sub text-ink-soft">Esc</kbd>{" "}
                {effectiveScope !== "all" ? "Reset scope" : "Close"}
              </>
            )}
          </span>
        </CommandFooter>
      </Command>
    </CommandDialog>
  );
}
