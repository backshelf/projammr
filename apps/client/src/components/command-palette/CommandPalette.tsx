"use client";
import { removeTrackFromCollection } from "@/actions/collections";
import type {
  PrefixCommand,
  PrefixRow,
} from "@/components/command-palette/action-context";
import {
  matchActions,
  matchPrefixCommand,
  PREFIX_COMMANDS,
  promotedActions,
  resultHref,
  typedCommandExamples,
} from "@/components/command-palette/action-context";
import {
  matchCollectionOpPrefix,
  planCollectionOp,
  type PendingCollectionOp,
} from "@/components/command-palette/collection-op";
import { useCommandPalette } from "@/components/command-palette/command-palette-context";
import {
  ALL_GROUP_CAP,
  isStudioType,
  mergeProjectResults,
  scopeServerTypes,
  searchLocalIndex,
  searchResultKey,
  sortStudioResults,
  withNoteLines,
  type PaletteRecents,
  type SearchScopeId,
} from "@/components/command-palette/local-search";
import {
  isPaletteCommand,
  SEARCH_LIMIT,
  type PaletteCommand,
  type PlayTarget,
} from "@/components/command-palette/palette-types";
import { usePins } from "@/components/pins/PinsProvider";
import { pinnedItems } from "@/components/sidebar/sidebar-lists";
import { PaletteEmptyView } from "@/components/command-palette/PaletteEmptyView";
import { PaletteSearchResults } from "@/components/command-palette/PaletteSearchResults";
import {
  PendingCollectionOpView,
  PrefixCommandView,
  TrackToCollectionPickerView,
} from "@/components/command-palette/PaletteSubModes";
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
import {
  searchOtherProjects,
  useSearch,
} from "@/components/command-palette/use-search";
import { PALETTE_SCOPE } from "@/components/commands/palette";
import {
  useActionContext,
  useCommandScope,
  useCommands,
  useRunCommand,
} from "@/components/commands/provider";
import type { ListedCommand } from "@/components/commands/types";
import { comboLabel } from "@/components/hotkeys/combo-format";
import { Searched } from "@/components/search/Highlight";
import {
  collectionToPlayable,
  trackToPlayable,
} from "@/components/music-player/play-track";
import { collectionOrigin } from "@/components/music-player/types";
import { linkTracksToCollection } from "@/entities/mutations";
import { useCurrentRoute } from "@/hooks/use-current-route";
import { useDebouncedRead } from "@/hooks/use-debounced-read";
import { useMutate } from "@/hooks/use-mutate";
import { searchNoteLines } from "@/lib/notes-client";
import { useShellPolicy } from "@/lib/policies/provider";
import { type ParsedRoute } from "@/lib/route-parser";
import { hrefFromParsedRoute } from "@/lib/utils";
import { startsWord } from "@/lib/search-scoring";
import { X } from "@backshelf/icons";
import { isActionError } from "@workspace/api/lib/action-result";
import {
  Command,
  CommandDialog,
  CommandFooter,
  CommandInput,
  CommandList,
  CommandShortcut,
} from "@workspace/ui/components/command";
import { useIsApplePlatform } from "@workspace/ui/hooks/use-apple-platform";
import { useIsMobile } from "@workspace/ui/hooks/use-mobile";
import { useRouter } from "next/navigation";
import {
  type KeyboardEvent,
  useCallback,
  useEffect,
  useMemo,
  useState,
} from "react";
import { toast } from "sonner";

export type { PaletteRecents };

const NO_SETTINGS: readonly SettingResult[] = [];

function isImeComposing(event: KeyboardEvent): boolean {
  return event.nativeEvent.isComposing || event.keyCode === 229;
}

export function CommandPalette({
  recents,
  settings = NO_SETTINGS,
}: {
  recents?: PaletteRecents;
  /** Every setting the caller can open in the settings hub. */
  settings?: readonly SettingResult[];
}) {
  const { open, setOpen, initialQuery } = useCommandPalette();
  useCommandScope(PALETTE_SCOPE, undefined, open, { modal: true });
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

  const projectId = actionContext.projectId ?? undefined;
  const route: ParsedRoute = actionContext.route;

  // Outside a project, non-project scopes only include All, Notes & Comments, Commands & Settings.
  const effectiveScope: SearchScopeId =
    projectId === undefined &&
    (scope === "collections" ||
      scope === "tracks" ||
      scope === "studio" ||
      scope === "files")
      ? "all"
      : scope;

  const scopedCollectionId =
    "collectionId" in route ? route.collectionId : undefined;
  const trackToCollectionMatch =
    pendingOp || !actionContext.canEdit || projectId === undefined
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
    isLoading: isProjectLoading,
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

  const listedRecents =
    projectId !== undefined && recents?.projectId === projectId
      ? recents
      : undefined;
  const pins = usePins();
  const pinned = useMemo(
    () =>
      listedRecents
        ? pinnedItems(
            pins?.pins ?? [],
            (listedRecents.indexTracks ?? listedRecents.tracks).filter(
              (track) => !track.archived
            ),
            (listedRecents.collections ?? []).filter(
              (collection) => !collection.archived
            )
          )
        : [],
    [pins, listedRecents]
  );
  const recentCollections = useMemo(
    () =>
      projectId !== undefined
        ? (listedRecents?.collections ?? [])
            .filter((collection) => !collection.archived)
            .filter(({ id }) => !pins?.isPinned({ kind: "collection", id }))
            .slice(0, 4)
        : [],
    [projectId, listedRecents, pins]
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

  const paletteCommands = useMemo(
    () =>
      commands.filter(isPaletteCommand).filter((command) => command.available),
    [commands]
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
  const searchesNotes =
    !inSubMode && (effectiveScope === "all" || effectiveScope === "notes");
  const { data: noteLines, settled: notesSettled } = useDebouncedRead(
    searchesNotes && trimmedQuery.length > 1 ? trimmedQuery : null,
    searchNoteLines
  );
  const isRemoteLoading = isProjectLoading || !notesSettled;
  const noteHits = useMemo(
    () => withNoteLines(localHits.notes, recents?.notes ?? [], noteLines),
    [localHits.notes, recents?.notes, noteLines]
  );
  const { data: otherProjectHits } = useDebouncedRead(
    !inSubMode && effectiveScope === "all" && trimmedQuery.length > 1
      ? trimmedQuery
      : null,
    (q, signal) => searchOtherProjects(q, projectId, signal)
  );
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

  const notesAndCommentsCount = commentHits.length + noteHits.length;
  const commandsAndSettingsCount =
    matchedActions.length + commandCandidates.length + matchedSettings.length;

  const scopeCounts: ScopeCounts = useMemo(
    () => ({
      collections: collectionHits.length,
      tracks: trackHits.length,
      studio: studioHits.length,
      notes: notesAndCommentsCount,
      files: assetHits.length,
      commands: commandsAndSettingsCount,
    }),
    [
      collectionHits.length,
      trackHits.length,
      studioHits.length,
      notesAndCommentsCount,
      assetHits.length,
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
  const showFiles = effectiveScope === "all" || effectiveScope === "files";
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

  // Combine Comments + Notes under one capped "Comments & Notebook" section.
  const visibleComments = showNotes ? commentHits.slice(0, cap) : [];
  const remainingNotesSlots = showNotes
    ? Math.max(0, cap - visibleComments.length)
    : 0;
  const visibleNotes = showNotes ? noteHits.slice(0, remainingNotesSlots) : [];
  const visibleAssets = showFiles ? assetHits.slice(0, cap) : [];

  // Combine Actions + Prefix candidates + Settings under "Commands & Settings".
  // Read off the local index alone, so a late server answer never moves a row
  // that is already under the reader's finger.
  const promotedCommands =
    effectiveScope === "all"
      ? promotedActions(
          matchedActions,
          trimmedQuery,
          localHits.projectResults.some(({ title }) =>
            startsWord(title, trimmedQuery)
          )
        )
      : [];
  const visibleActions = showCommands
    ? matchedActions
        .filter((command) => !promotedCommands.includes(command))
        .slice(0, effectiveScope === "all" ? 3 : SEARCH_LIMIT)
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
  const visibleElsewhere = showProjects
    ? (otherProjectHits ?? []).slice(0, cap)
    : [];

  const totalVisibleMatches =
    promotedCommands.length +
    visibleCollections.length +
    visibleTracks.length +
    visibleStudio.length +
    visibleComments.length +
    visibleNotes.length +
    visibleAssets.length +
    visibleActions.length +
    visibleCandidates.length +
    visibleSettings.length +
    visibleElsewhere.length +
    visibleProjects.length;

  // Map every playable row's `cmdk` item value to its play target for `⌘↵`.
  const playTargetByValue = useMemo(() => {
    const map = new Map<string, PlayTarget>();
    for (const { kind, row } of pinned) {
      map.set(`pinned-${kind}-${row.id}`, {
        kind,
        id: row.id,
        title: row.title,
      });
    }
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
    for (const col of listedRecents?.collections ?? []) {
      map.set(searchResultKey({ type: "collection", id: col.id }), {
        kind: "collection",
        id: col.id,
        title: col.title,
      });
    }
    for (const track of listedRecents?.indexTracks ?? recentTracks) {
      map.set(searchResultKey({ type: "track", id: track.id }), {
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
  }, [
    listedRecents?.collections,
    listedRecents?.indexTracks,
    pinned,
    recentCollections,
    recentTracks,
    visibleCollections,
    visibleTracks,
  ]);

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
        actionContext.playerActions.playNow(
          items,
          0,
          target.kind === "collection"
            ? collectionOrigin(target.id, items, target.title)
            : null
        );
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

  // The highlighted row may not be in the new scope: letting go of it has the
  // list highlight its own first row.
  function changeScope(next: SearchScopeId) {
    setScope(next);
    setSelectedValue("");
  }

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
        canEdit: listedRecents?.canEdit ?? actionContext.canEdit,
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

  function handleInputKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (isImeComposing(event)) return;

    if (event.key === "Backspace" && query.length === 0 && pendingOp) {
      setPendingOp(null);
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
        changeScope("all");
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

  const projectName = recents?.projects?.find(
    (project) => project.id === projectId
  )?.name;
  const highlightedPlayable = playTargetByValue.has(selectedValue);

  return (
    <CommandDialog open={open} onOpenChange={onOpenChange}>
      <Command
        shouldFilter={false}
        // cmdk's default vim bindings call preventDefault() on Ctrl+K to move
        // selection up, which swallows `mod+k` before the keymap can close the
        // palette on Windows/Linux.
        vimBindings={false}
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
                  ? `Search ${projectName ?? "this project"}…`
                  : `Search ${projectName ?? "this project"}, notes, or commands…`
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
            onSelect={changeScope}
            counts={scopeCounts}
            showCounts={trimmedQuery.length > 0}
            projectScoped={projectId !== undefined}
          />
        )}

        <span role="status" aria-live="polite" className="sr-only">
          {displayedLiveStatus}
        </span>

        <Searched query={inSubMode ? undefined : trimmedQuery}>
          <CommandList aria-busy={isRemoteLoading && trimmedQuery.length > 0}>
            {pendingOp ? (
              <PendingCollectionOpView
                query={query}
                trimmedQuery={trimmedQuery}
                collectionPickerResults={collectionPickerResults}
                onPickCollection={(result) => void pickCollectionForOp(result)}
              />
            ) : trackToCollectionMatch ? (
              <TrackToCollectionPickerView
                verb={trackToCollectionMatch.verb}
                remainder={trackToCollectionMatch.remainder}
                trackPickerResults={trackPickerResults}
                onPickTrack={pickTrackForCollectionOp}
              />
            ) : trimmedQuery.length === 0 ? (
              <PaletteEmptyView
                effectiveScope={effectiveScope}
                projectId={projectId}
                recents={recents}
                listedRecents={listedRecents}
                pinned={pinned}
                recentCollections={recentCollections}
                recentTracks={recentTracks}
                recentSessions={recentSessions}
                paletteCommands={paletteCommands}
                paletteEmptyGroups={paletteEmptyGroups}
                quickJumps={quickJumps}
                typedExamples={typedCommandExamples(actionContext)}
                settings={settings}
                canPlay={canPlay}
                commandShortcut={commandShortcut}
                onGo={go}
                onSelectRoute={select}
                onOpenResult={openResult}
                onRunCommand={runCommandRow}
                onPickCandidate={pickCommandCandidate}
                onPlay={(target) => void playTarget(target)}
              />
            ) : activePrefixMatch ? (
              <PrefixCommandView
                command={activePrefixMatch.command}
                remainder={activePrefixMatch.remainder}
                results={prefixResults}
                isLoading={isPrefixLoading}
                onRun={runPrefixCommand}
              />
            ) : (
              <PaletteSearchResults
                effectiveScope={effectiveScope}
                trimmedQuery={trimmedQuery}
                isRemoteLoading={isRemoteLoading}
                totalVisibleMatches={totalVisibleMatches}
                collectionHitsCount={collectionHits.length}
                trackHitsCount={trackHits.length}
                studioHitsCount={studioHits.length}
                notesAndCommentsCount={notesAndCommentsCount}
                assetHitsCount={assetHits.length}
                commandsAndSettingsCount={commandsAndSettingsCount}
                promotedCommands={promotedCommands}
                visibleCollections={visibleCollections}
                visibleTracks={visibleTracks}
                visibleStudio={visibleStudio}
                visibleComments={visibleComments}
                visibleNotes={visibleNotes}
                visibleAssets={visibleAssets}
                visibleActions={visibleActions}
                visibleCandidates={visibleCandidates}
                visibleSettings={visibleSettings}
                otherProjectHits={visibleElsewhere}
                visibleProjects={visibleProjects}
                canPlay={canPlay}
                commandShortcut={commandShortcut}
                onSetScope={changeScope}
                onOpenResult={openResult}
                onGo={go}
                onRunCommand={runCommandRow}
                onPickCandidate={pickCommandCandidate}
                onPlay={(target) => void playTarget(target)}
              />
            )}
          </CommandList>
        </Searched>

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
