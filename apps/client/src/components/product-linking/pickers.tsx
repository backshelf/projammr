"use client";

import { getCollectionSummaries } from "@/actions/projects";
import { getSessionSummaries } from "@/actions/sessions";
import { getTrackSummaries } from "@/actions/tracks";
import { RecordSleeve, SearchIconSlot } from "@/components/art/RecordSleeve";
import {
  type PlacedSet,
  useSetPlace,
} from "@/components/session/use-set-place";
import { linkTracksToCollection } from "@/entities/mutations";
import { useMutate } from "@/hooks/use-mutate";
import { useProject } from "@/hooks/use-project-role";
import { withoutArchived } from "@/lib/archived";
import { clientGetCollectionTrackSummaries } from "@/lib/client-api";
import { dawNameOf } from "@/lib/daw";
import { scoreMultiField } from "@/lib/search-scoring";
import { Disc } from "@backshelf/icons";
import type {
  CollectionSummary,
  SessionSummary,
  TrackSummary,
} from "@workspace/api/api";
import { isActionError } from "@workspace/api/lib/action-result";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@workspace/ui/components/alert-dialog";
import { StatusChip } from "@workspace/ui/components/status-chip";
import { useCallback, useState } from "react";
import { toast } from "sonner";

import { EntityPicker, PickerDetail, type PickerLoad } from "./EntityPicker";
import { trackMatches, TrackRow } from "./picker-rows";

/*
 * One picker per link the app offers. Each is the generic picker plus the
 * three things that differ: what to load, how a row reads, and what a pick
 * does.
 */

/** Tracks in the project, to add to a collection. */
export function TrackPicker({ collectionId }: { collectionId: number }) {
  const { id: projectId } = useProject();
  const mutate = useMutate();
  const load = useCallback<PickerLoad<TrackSummary>>(async () => {
    const [tracks, members] = await Promise.all([
      getTrackSummaries(projectId),
      clientGetCollectionTrackSummaries(collectionId),
    ]);
    if (isActionError(tracks)) return tracks;
    return {
      items: tracks,
      linkedIds: isActionError(members) ? [] : members.map((t) => t.id),
    };
  }, [projectId, collectionId]);

  return (
    <EntityPicker
      load={load}
      matches={trackMatches}
      renderRow={(track) => <TrackRow track={track} />}
      placeholder="Search by title, artist, collection, key or BPM…"
      emptyLabel="No tracks yet. Create one first."
      onPick={async (track) => {
        const result = await mutate(
          linkTracksToCollection(collectionId, [track.id])
        );
        if (isActionError(result)) {
          toast.error(result.error);
          return false;
        }
        toast.success(`Added "${track.title}" to collection`);
        return true;
      }}
    />
  );
}

/** Collections in the project, to add a track to. */
export function CollectionPicker({
  trackId,
  linkedIds = [],
}: {
  trackId: number;
  /** Collections the track is already in. */
  linkedIds?: number[];
}) {
  const { id: projectId } = useProject();
  const mutate = useMutate();
  // The caller's array is a fresh literal per render; its contents are what
  // matter, so the loader is keyed on them rather than on the array.
  const linkedKey = linkedIds.join(",");
  const load = useCallback<PickerLoad<CollectionSummary>>(async () => {
    const result = await getCollectionSummaries(projectId);
    return isActionError(result)
      ? result
      : {
          items: withoutArchived(result),
          linkedIds: linkedKey ? linkedKey.split(",").map(Number) : [],
        };
  }, [projectId, linkedKey]);

  return (
    <EntityPicker
      load={load}
      matches={(c, q) =>
        scoreMultiField(
          [
            { text: c.title, weight: 1.0, strong: true },
            { text: c.releaseDate?.slice(0, 4), weight: 0.4 },
          ],
          q
        ).score
      }
      renderRow={(c) => {
        const count = `${c.trackCount} ${c.trackCount === 1 ? "track" : "tracks"}`;
        const year = c.releaseDate?.slice(0, 4);
        return (
          <>
            <RecordSleeve artwork={c.artwork} kind="collection" />
            <span className="min-w-0 flex-1">
              <span className="block truncate font-medium text-ink">
                {c.title}
              </span>
              <PickerDetail>{year ? `${count} · ${year}` : count}</PickerDetail>
            </span>
          </>
        );
      }}
      placeholder="Search collections…"
      emptyLabel="No collections yet. Create one first."
      onPick={async (collection) => {
        const result = await mutate(
          linkTracksToCollection(collection.id, [trackId])
        );
        if (isActionError(result)) {
          toast.error(result.error);
          return false;
        }
        toast.success(`Added to "${collection.title}"`);
        return true;
      }}
    />
  );
}

/** A question asked before a pick goes through, and what to tell the picker. */
type PendingMove = {
  session: SessionSummary;
  answer: (move: boolean) => void;
};

/**
 * Sets in the project, to link to a track. Those on no track come first, and
 * each other says which track it is on: picking one takes it from there, so it
 * asks first.
 */
export function SessionPicker({
  trackId,
  onPicked,
}: {
  trackId: number;
  onPicked?: (session: SessionSummary) => void;
}) {
  const { id: projectId } = useProject();
  const { link } = useSetPlace();
  const [moving, setMoving] = useState<PendingMove | null>(null);
  const [asking, setAsking] = useState(false);
  const load = useCallback<PickerLoad<SessionSummary>>(async () => {
    const result = await getSessionSummaries(projectId);
    if (isActionError(result)) return result;
    return {
      items: [
        ...result.filter((s) => s.trackId === null),
        ...result.filter((s) => s.trackId !== null),
      ],
      linkedIds: result.filter((s) => s.trackId === trackId).map((s) => s.id),
    };
  }, [projectId, trackId]);

  const confirmMove = (session: SessionSummary) =>
    new Promise<boolean>((resolve) => {
      setMoving({ session, answer: resolve });
      setAsking(true);
    });
  const answer = (move: boolean) => {
    moving?.answer(move);
    setAsking(false);
  };

  return (
    <>
      <EntityPicker
        load={load}
        matches={(s, q) =>
          scoreMultiField(
            [
              { text: s.name, weight: 1.0, strong: true },
              { text: dawNameOf(s), weight: 0.6 },
              { text: s.trackTitle, weight: 0.6 },
            ],
            q
          ).score
        }
        renderRow={(session) => (
          <>
            <SearchIconSlot>
              <Disc />
            </SearchIconSlot>
            <span className="min-w-0 flex-1">
              <span className="flex min-w-0 items-center gap-2">
                <span className="truncate font-medium text-ink">
                  {session.name}
                </span>
                {session.main && (
                  <StatusChip
                    flag
                    colour="var(--ink-soft)"
                    className="flex-none"
                  >
                    Main
                  </StatusChip>
                )}
              </span>
              <PickerDetail>
                {[
                  dawNameOf(session),
                  session.trackTitle && `on ${session.trackTitle}`,
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </PickerDetail>
            </span>
          </>
        )}
        placeholder="Search by name, track or DAW…"
        emptyLabel="No sets yet. Create one first."
        onPick={async (session) => {
          if (session.trackId !== null && !(await confirmMove(session))) {
            return false;
          }
          const linked = await link(session, trackId);
          if (linked) onPicked?.(session);
          return linked;
        }}
      />
      <AlertDialog
        open={asking}
        onOpenChange={(open) => {
          if (!open) answer(false);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              Move from {moving?.session.trackTitle ?? "its track"}?
            </AlertDialogTitle>
            <AlertDialogDescription>
              A set is on one track at a time. &ldquo;{moving?.session.name}
              &rdquo; comes here with its whole history.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={() => answer(true)}>
              Move set
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

/** Tracks in the project, to link a set to. `homeHref`: see `useSetPlace`. */
export function TrackPickerForSession({
  set,
  homeHref,
  onPicked,
}: {
  set: PlacedSet;
  homeHref?: string;
  onPicked?: () => void;
}) {
  const { id: projectId } = useProject();
  const { link } = useSetPlace(homeHref);
  const { trackId } = set;
  const load = useCallback<PickerLoad<TrackSummary>>(async () => {
    const result = await getTrackSummaries(projectId);
    return isActionError(result)
      ? result
      : { items: result, linkedIds: trackId ? [trackId] : [] };
  }, [projectId, trackId]);

  return (
    <EntityPicker
      load={load}
      matches={trackMatches}
      renderRow={(track) => <TrackRow track={track} />}
      placeholder="Search by title, artist, collection, key or BPM…"
      emptyLabel="No tracks yet. Create one first."
      singleSelect
      onPick={async (track) => {
        const linked = await link(set, track.id);
        if (linked) onPicked?.();
        return linked;
      }}
    />
  );
}
