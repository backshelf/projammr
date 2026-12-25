"use client";

import { dawNameOf } from "@/lib/daw";
import { AppLink } from "@/components/navigation/AppLink";
import {
  assignSession,
  patchEntityFields,
  unassignSession,
} from "@/entities/mutations";
import { useMutate } from "@/hooks/use-mutate";
import { toastActionResult } from "@/lib/action-toast";
import { clientGetTrackSummaries } from "@/lib/client-api";
import { useFeedbackPolicy } from "@/lib/policies/provider";
import { hrefFromParsedRoute } from "@/lib/utils";
import { EyeOff, Link as LinkIcon, Plus } from "@backshelf/icons";
import type {
  ActionError,
  ProjectToday,
  TrackSummary,
} from "@workspace/api/api";
import { isActionError } from "@workspace/api/lib/action-result";
import { Button } from "@workspace/ui/components/button";
import { useFormat } from "@workspace/ui/components/format-provider";
import { Arrive } from "@workspace/ui/components/layout/arrive";
import {
  Row,
  RowMain,
  RowMeta,
  RowTitle,
  Rows,
} from "@workspace/ui/components/layout/rows";
import { SectionHead } from "@workspace/ui/components/layout/section-head";
import {
  ResponsivePicker,
  ResponsivePickerContent,
  ResponsivePickerEmpty,
  ResponsivePickerItem,
  ResponsivePickerList,
  ResponsivePickerSearch,
} from "@workspace/ui/components/responsive-picker";
import { StatusChip } from "@workspace/ui/components/status-chip";
import { pluralizeCount } from "@workspace/session-diff/format";
import { useRouter } from "next/navigation";
import {
  useCallback,
  useMemo,
  useOptimistic,
  useState,
  useTransition,
} from "react";
import { toast } from "sonner";
import { cleanSetTitle, suggestTrackMatch } from "./unassigned-helpers";

export type UnassignedSetItem =
  ProjectToday["unassignedSets"]["sessions"][number];

function setMetaParts(
  item: UnassignedSetItem,
  format: ReturnType<typeof useFormat>
): string[] {
  const parts: string[] = [];
  const daw = dawNameOf(item);
  if (daw) parts.push(daw);
  if (item.saveCount > 0) parts.push(pluralizeCount(item.saveCount, "save"));
  const lastActivity =
    item.lastSaveAt ?? item.localFileUpdatedAt ?? item.updatedAt;
  if (lastActivity) parts.push(`saved ${format.relative(lastActivity)}`);
  const key = format.key(item.rootNote, item.scale);
  if (key) parts.push(key);
  if (item.tempo != null) parts.push(format.tempo(item.tempo));
  return parts;
}

const EMPTY_IDS: ReadonlySet<number> = new Set();

function LinkSetToTrackPicker({
  projectId,
  item,
  tracks,
  loadingTracks,
  onOpen,
  onSelectTrack,
}: {
  projectId: number;
  item: UnassignedSetItem;
  tracks: TrackSummary[] | null;
  loadingTracks: boolean;
  onOpen: () => void;
  onSelectTrack: (track: TrackSummary) => void;
}) {
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);

  const suggested = useMemo(
    () => (tracks ? suggestTrackMatch(item.name, tracks) : null),
    [tracks, item.name]
  );

  const orderedTracks = useMemo(() => {
    if (!tracks) return [];
    const q = query.trim().toLowerCase();
    const filtered = tracks.filter((track) => {
      if (!q) return true;
      return (
        track.title.toLowerCase().includes(q) ||
        (track.artists ?? []).some((a) => a.toLowerCase().includes(q))
      );
    });
    if (!suggested) return filtered;
    const match = filtered.find((t) => t.id === suggested.id);
    if (!match) return filtered;
    return [match, ...filtered.filter((t) => t.id !== suggested.id)];
  }, [tracks, query, suggested]);

  return (
    <ResponsivePicker
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) onOpen();
      }}
      searchValue={query}
      onSearchChange={setQuery}
      align="end"
      trigger={
        <Button
          type="button"
          variant="ghost"
          size="xs"
          className="text-ink-soft hover:text-ink"
        >
          <LinkIcon size={14} aria-hidden />
          <span>Link to track</span>
        </Button>
      }
    >
      <ResponsivePickerContent
        title={`Link "${item.name}" to a track`}
        align="end"
        desktopClassName="w-72"
      >
        <ResponsivePickerSearch placeholder="Search tracks…" />
        <ResponsivePickerList>
          {loadingTracks && tracks === null ? (
            <ResponsivePickerEmpty>Loading tracks…</ResponsivePickerEmpty>
          ) : orderedTracks.length === 0 ? (
            <ResponsivePickerEmpty>
              {tracks && tracks.length === 0
                ? "No tracks in this project yet."
                : "No matching tracks."}
            </ResponsivePickerEmpty>
          ) : (
            orderedTracks.map((track) => {
              const isSuggested = suggested?.id === track.id;
              return (
                <ResponsivePickerItem
                  key={track.id}
                  onSelect={() => onSelectTrack(track)}
                  description={
                    isSuggested ? (
                      <span className="inline-flex items-center gap-1.5 text-art">
                        Suggested match
                        {track.artists?.length
                          ? ` · ${track.artists.join(", ")}`
                          : ""}
                      </span>
                    ) : track.artists?.length ? (
                      track.artists.join(", ")
                    ) : undefined
                  }
                >
                  <span className="inline-flex items-center gap-2">
                    <span className="truncate">{track.title}</span>
                    {isSuggested && (
                      <StatusChip flag colour="var(--art)">
                        Match
                      </StatusChip>
                    )}
                  </span>
                </ResponsivePickerItem>
              );
            })
          )}
        </ResponsivePickerList>
        <div className="border-t border-rule px-2 pt-1.5 text-micro text-ink-soft">
          <AppLink
            href={hrefFromParsedRoute({ kind: "track-all" }, projectId)}
            className="hover:text-ink"
          >
            Browse all tracks
          </AppLink>
        </div>
      </ResponsivePickerContent>
    </ResponsivePicker>
  );
}

export function UnassignedSetsList({
  projectId,
  sessions,
  total,
}: {
  projectId: number;
  sessions: readonly UnassignedSetItem[];
  total: number;
}) {
  const router = useRouter();
  const mutate = useMutate();
  const format = useFormat();
  const feedback = useFeedbackPolicy();

  const [, startTransition] = useTransition();
  const [hiddenIds, updateHiddenIds] = useOptimistic<
    ReadonlySet<number>,
    { type: "hide" | "show"; id: number }
  >(EMPTY_IDS, (state, action) => {
    const next = new Set(state);
    if (action.type === "hide") next.add(action.id);
    else next.delete(action.id);
    return next;
  });
  const [tracks, setTracks] = useState<TrackSummary[] | null>(null);
  const [loadingTracks, setLoadingTracks] = useState(false);

  const loadTracks = useCallback(async () => {
    if (tracks !== null || loadingTracks) return;
    setLoadingTracks(true);
    try {
      const result = await clientGetTrackSummaries(projectId);
      setTracks(isActionError(result) ? [] : result);
    } finally {
      setLoadingTracks(false);
    }
  }, [projectId, tracks, loadingTracks]);

  /**
   * Hides a row while `write` runs. The row comes back when the write fails, and
   * a rejection is toasted here: escaping the transition, it would replace the
   * page with the nearest error boundary.
   */
  const actOnRow = useCallback(
    (
      item: UnassignedSetItem,
      write: () => Promise<ActionError | undefined>
    ) => {
      startTransition(async () => {
        updateHiddenIds({ type: "hide", id: item.id });
        const failure = await write().catch(() => ({
          error: `Failed to update "${item.name}"`,
        }));
        if (!failure) return;
        updateHiddenIds({ type: "show", id: item.id });
        toast.error(failure.error);
      });
    },
    [updateHiddenIds]
  );

  const handleLinkToTrack = useCallback(
    (item: UnassignedSetItem, track: TrackSummary) => {
      actOnRow(item, async () => {
        const res = await mutate(assignSession(item.id, { trackId: track.id }));
        if (isActionError(res)) return res;
        toastActionResult(
          {
            ok: true,
            message: `Linked "${item.name}" to "${res.track.title}"`,
            undo: async () => {
              startTransition(() => {
                updateHiddenIds({ type: "show", id: item.id });
              });
              const undone = await mutate(unassignSession(item.id));
              if (isActionError(undone)) {
                return { ok: false, message: undone.error };
              }
              return {
                ok: true,
                message: `Unlinked "${item.name}"`,
              };
            },
          },
          feedback.undoWindowMs
        );
      });
    },
    [actOnRow, feedback.undoWindowMs, mutate, updateHiddenIds]
  );

  const handleCreateTrack = useCallback(
    (item: UnassignedSetItem) => {
      actOnRow(item, async () => {
        const title = cleanSetTitle(item.name);
        const res = await mutate(
          assignSession(item.id, { createTrack: { title } })
        );
        if (isActionError(res)) return res;

        const created = res.track;
        setTracks(null);

        const trackHref = hrefFromParsedRoute(
          { kind: "track", trackId: created.id },
          projectId
        );
        toast.success(`Created "${created.title}" from "${item.name}"`, {
          duration: feedback.undoWindowMs,
          action: {
            label: "Open",
            onClick: () => router.push(trackHref),
          },
          cancel: {
            label: "Undo",
            onClick: () => {
              startTransition(async () => {
                updateHiddenIds({ type: "show", id: item.id });
                try {
                  const undone = await mutate(
                    unassignSession(item.id, created.id)
                  );
                  if (isActionError(undone)) {
                    toast.error(undone.error);
                    return;
                  }
                  if (undone.trackRemoved) {
                    setTracks(null);
                    toast.success(`Reverted "${created.title}"`);
                  } else {
                    toast.success(
                      `Unlinked "${item.name}" — kept "${created.title}" because it has changes`
                    );
                  }
                } catch {
                  toast.error("Failed to undo");
                }
              });
            },
          },
        });
      });
    },
    [
      actOnRow,
      feedback.undoWindowMs,
      mutate,
      projectId,
      router,
      updateHiddenIds,
    ]
  );

  const handleIgnore = useCallback(
    (item: UnassignedSetItem) => {
      actOnRow(item, async () => {
        const res = await mutate(
          patchEntityFields("session", item.id, {
            inboxDismissedAt: new Date().toISOString(),
          })
        );
        if (isActionError(res)) return res;
        toastActionResult(
          {
            ok: true,
            message: `Ignored "${item.name}"`,
            undo: async () => {
              startTransition(() => {
                updateHiddenIds({ type: "show", id: item.id });
              });
              const undone = await mutate(
                patchEntityFields("session", item.id, {
                  inboxDismissedAt: null,
                })
              );
              if (isActionError(undone)) {
                return { ok: false, message: undone.error };
              }
              return {
                ok: true,
                message: `Restored "${item.name}"`,
              };
            },
          },
          feedback.undoWindowMs
        );
      });
    },
    [actOnRow, feedback.undoWindowMs, mutate, updateHiddenIds]
  );

  const visibleSessions = sessions.filter((item) => !hiddenIds.has(item.id));
  const hiddenCount = sessions.length - visibleSessions.length;
  const visibleCount = Math.max(0, total - hiddenCount);

  if (visibleSessions.length === 0 && visibleCount === 0) return null;

  return (
    <Arrive>
      <section id="unassigned-sets">
        <SectionHead
          count={visibleCount}
          action={
            visibleCount > visibleSessions.length ? (
              <AppLink
                href={`${hrefFromParsedRoute({ kind: "session-all" }, projectId)}?unassigned=true`}
                className="text-micro text-ink-soft hover:text-ink"
              >
                View all
              </AppLink>
            ) : undefined
          }
        >
          UNASSIGNED DAW SETS
        </SectionHead>
        <Rows>
          {visibleSessions.map((item) => {
            const meta = setMetaParts(item, format).join(" · ");
            return (
              <Row key={item.id} className="flex-wrap justify-between gap-y-2">
                <RowMain>
                  <AppLink
                    href={hrefFromParsedRoute(
                      { kind: "session", sessionId: item.id },
                      projectId
                    )}
                    className="block min-w-0"
                  >
                    <RowTitle>{item.name}</RowTitle>
                  </AppLink>
                  {meta && <RowMeta>{meta}</RowMeta>}
                </RowMain>
                <div className="flex shrink-0 items-center gap-1">
                  <LinkSetToTrackPicker
                    projectId={projectId}
                    item={item}
                    tracks={tracks}
                    loadingTracks={loadingTracks}
                    onOpen={() => {
                      void loadTracks();
                    }}
                    onSelectTrack={(track) => {
                      handleLinkToTrack(item, track);
                    }}
                  />
                  <Button
                    type="button"
                    variant="ghost"
                    size="xs"
                    onClick={() => {
                      handleCreateTrack(item);
                    }}
                    className="text-ink-soft hover:text-ink"
                  >
                    <Plus size={14} aria-hidden />
                    <span>New track</span>
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="xs"
                    aria-label={`Ignore ${item.name}`}
                    onClick={() => {
                      handleIgnore(item);
                    }}
                    className="text-ink-soft hover:text-ink"
                  >
                    <EyeOff size={14} aria-hidden />
                    <span>Ignore</span>
                  </Button>
                </div>
              </Row>
            );
          })}
        </Rows>
      </section>
    </Arrive>
  );
}
