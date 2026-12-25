"use client";

import { getCollectionSummaries } from "@/actions/projects";
import {
  type AudioImportProgress,
  createTrackFromAudio,
  noProgress,
} from "@/components/audio-import/create-track-from-audio";
import {
  type AudioTrackDraft,
  draftTracks,
} from "@/components/audio-import/group-files";
import { useMutate } from "@/hooks/use-mutate";
import { namingArchived } from "@/lib/archived";
import { clientGetTrackSummaries } from "@/lib/client-api";
import { hrefFromParsedRoute } from "@/lib/utils";
import { Check, X } from "@backshelf/icons";
import type { CollectionSummary, TrackSummary } from "@workspace/api/api";
import { isActionError } from "@workspace/api/lib/action-result";
import { pluralizeCount } from "@workspace/session-diff/format";
import { Button } from "@workspace/ui/components/button";
import { Checkbox } from "@workspace/ui/components/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
} from "@workspace/ui/components/dialog";
import { useFormat } from "@workspace/ui/components/format-provider";
import { Input } from "@workspace/ui/components/input";
import { Label } from "@workspace/ui/components/label";
import { NativeSelect } from "@workspace/ui/components/native-select";
import { Spinner } from "@workspace/ui/components/spinner";
import { useRouter } from "next/navigation";
import { type FormEvent, useEffect, useId, useRef, useState } from "react";
import { toast } from "sonner";

/** What an import can go in: the live rows, and the one it was opened from even
 *  when that is archived, named so. */
const offered = <
  Row extends { id: number; title: string; archivedAt: string | null },
>(
  rows: readonly Row[],
  openedFrom: number | undefined
) =>
  namingArchived(rows).filter(
    (row) => row.archivedAt === null || row.id === openedFrom
  );

type Draft = AudioTrackDraft & {
  id: number;
  status: "waiting" | "working" | "done" | "failed";
  /** Fraction of its files sent, 0 to 1. */
  sent: number;
  error?: string;
};

const drafted = (files: readonly File[], together: boolean): Draft[] =>
  draftTracks(files, { together }).map((draft, id) => ({
    ...draft,
    id,
    status: "waiting",
    sent: 0,
  }));

/**
 * What a set of audio files will become, before any of it is made: a track per
 * file with a title to change, the collection they go in, and whether "Song v1"
 * and "Song v2" are one track. A single file may be a version of a track that
 * exists instead. Mounted once per set of files.
 */
export function AudioImportDialog({
  projectId,
  files,
  initialCollectionId,
  initialTrackId,
  open,
  onOpenChange,
}: {
  projectId: number;
  files: readonly File[];
  initialCollectionId?: number;
  initialTrackId?: number;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const router = useRouter();
  const mutate = useMutate();
  const collectionFieldId = useId();
  const trackFieldId = useId();

  const canGroup = draftTracks(files, { together: true }).length < files.length;
  const [together, setTogether] = useState(canGroup);
  const [drafts, setDrafts] = useState(() => drafted(files, canGroup));
  const [collections, setCollections] = useState<CollectionSummary[]>([]);
  const [collectionId, setCollectionId] = useState(initialCollectionId);
  const [tracks, setTracks] = useState<TrackSummary[]>([]);
  const [trackId, setTrackId] = useState(initialTrackId);
  const [running, setRunning] = useState(false);
  const stopRef = useRef(false);
  const progressRef = useRef(new Map<number, AudioImportProgress>());

  useEffect(() => {
    let current = true;
    void getCollectionSummaries(projectId).then((result) => {
      if (current && !isActionError(result))
        setCollections(offered(result, initialCollectionId));
    });
    if (files.length === 1) {
      void clientGetTrackSummaries(projectId).then((result) => {
        if (current && !isActionError(result))
          setTracks(offered(result, initialTrackId));
      });
    }
    return () => {
      current = false;
    };
  }, [projectId, files, initialCollectionId, initialTrackId]);

  const patch = (id: number, changes: Partial<Draft>) =>
    setDrafts((prev) =>
      prev.map((draft) => (draft.id === id ? { ...draft, ...changes } : draft))
    );

  const started = drafts.some((draft) => draft.status !== "waiting");
  const left = drafts.filter((draft) => draft.status !== "done");
  const failed = drafts.some((draft) => draft.status === "failed");
  // Only offered for one file; several go to a track's own page.
  const targetTrackId = files.length === 1 ? trackId : undefined;

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (running) return;
    setRunning(true);
    stopRef.current = false;
    let lastTrackId: number | undefined;
    let allDone = true;
    for (const { id, title, files } of left) {
      if (stopRef.current) {
        allDone = false;
        break;
      }
      patch(id, { status: "working", error: undefined });
      const progress = progressRef.current.get(id) ?? noProgress();
      progressRef.current.set(id, progress);
      const result = await mutate(
        createTrackFromAudio(
          {
            projectId,
            files,
            title: title.trim(),
            trackId: targetTrackId,
            collectionId,
          },
          progress,
          (sent) => patch(id, { sent })
        )
      );
      if (isActionError(result)) {
        allDone = false;
        patch(id, { status: "failed", error: result.error });
      } else {
        lastTrackId = result.trackId;
        patch(id, { status: "done" });
      }
    }
    setRunning(false);
    if (!allDone) return;

    onOpenChange(false);
    if (drafts.length === 1 && lastTrackId !== undefined) {
      toast.success(
        targetTrackId === undefined
          ? `Created "${drafts[0]!.title.trim()}"`
          : "Added as a new version"
      );
      router.push(
        hrefFromParsedRoute({ kind: "track", trackId: lastTrackId }, projectId)
      );
      return;
    }
    toast.success(`Created ${pluralizeCount(drafts.length, "track")}`);
  };

  return (
    <Dialog
      open={open}
      // An import under way is stopped by its button, not by a stray press.
      onOpenChange={(next) => !running && onOpenChange(next)}
    >
      <DialogContent className="flex flex-col bg-paper sm:max-w-xl">
        <form onSubmit={submit} className="flex min-h-0 flex-1 flex-col gap-4">
          <DialogTitle>Import audio</DialogTitle>
          <DialogDescription>
            {files.length === 1
              ? "Make a track from this file, or add it to one you have."
              : "Each row becomes a track, with its audio as the first version."}
          </DialogDescription>

          {canGroup && (
            <label className="flex items-center gap-2.5 text-small text-ink coarse:min-h-11">
              <Checkbox
                checked={together}
                disabled={started}
                onChange={(event) => {
                  setTogether(event.target.checked);
                  setDrafts(drafted(files, event.target.checked));
                }}
              />
              Put numbered files of one song in one track, as its versions
            </label>
          )}

          <ul
            aria-label="Tracks to create"
            className="-mx-2 min-h-16 flex-1 divide-y divide-rule overflow-y-auto border-y border-rule px-2"
          >
            {drafts.map((draft) => (
              <DraftRow
                key={draft.id}
                draft={draft}
                // The title is the existing track's when there is one.
                titled={targetTrackId === undefined}
                locked={running || draft.status === "done"}
                onTitle={(title) => patch(draft.id, { title })}
                onRemove={
                  drafts.length > 1 && !running && draft.status !== "done"
                    ? () =>
                        setDrafts((prev) =>
                          prev.filter((other) => other.id !== draft.id)
                        )
                    : undefined
                }
              />
            ))}
          </ul>

          {files.length === 1 && tracks.length > 0 && (
            <div className="grid gap-1.5">
              <Label htmlFor={trackFieldId}>Add to</Label>
              <NativeSelect
                id={trackFieldId}
                value={trackId ?? ""}
                disabled={started}
                onChange={(event) =>
                  setTrackId(Number(event.target.value) || undefined)
                }
              >
                <option value="">A new track</option>
                <optgroup label="A new version of">
                  {tracks.map((track) => (
                    <option key={track.id} value={track.id}>
                      {track.title}
                    </option>
                  ))}
                </optgroup>
              </NativeSelect>
            </div>
          )}

          {targetTrackId === undefined && collections.length > 0 && (
            <div className="grid gap-1.5">
              <Label htmlFor={collectionFieldId}>Collection</Label>
              <NativeSelect
                id={collectionFieldId}
                value={collectionId ?? ""}
                disabled={started}
                onChange={(event) =>
                  setCollectionId(Number(event.target.value) || undefined)
                }
              >
                <option value="">No collection</option>
                {collections.map((collection) => (
                  <option key={collection.id} value={collection.id}>
                    {collection.title}
                  </option>
                ))}
              </NativeSelect>
            </div>
          )}

          <DialogFooter>
            {running ? (
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  stopRef.current = true;
                  toast("Stopping after this track");
                }}
              >
                Stop
              </Button>
            ) : (
              <Button
                type="button"
                variant="outline"
                onClick={() => onOpenChange(false)}
              >
                {started ? "Close" : "Cancel"}
              </Button>
            )}
            <Button type="submit" disabled={running}>
              {running
                ? "Importing…"
                : failed
                  ? "Try again"
                  : targetTrackId !== undefined
                    ? "Add version"
                    : `Create ${pluralizeCount(left.length, "track")}`}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function DraftRow({
  draft,
  titled,
  locked,
  onTitle,
  onRemove,
}: {
  draft: Draft;
  titled: boolean;
  locked: boolean;
  onTitle: (title: string) => void;
  onRemove?: () => void;
}) {
  const format = useFormat();
  const names = draft.files.map((file) => file.name).join(", ");
  const size = draft.files.reduce((sum, file) => sum + file.size, 0);
  return (
    <li className="flex items-center gap-2 py-2.5">
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        {titled && (
          <Input
            aria-label={`Title for ${names}`}
            value={draft.title}
            disabled={locked}
            required
            pattern=".*\S.*"
            title="A title"
            onChange={(event) => onTitle(event.target.value)}
          />
        )}
        <p
          className="truncate font-mono text-micro text-ink-soft"
          title={names}
        >
          {format.bytes(size)}
          {draft.files.length > 1 && ` · ${draft.files.length} versions`} ·{" "}
          {names}
        </p>
        {draft.status === "failed" && (
          <p role="alert" className="text-small text-danger">
            {draft.error}
          </p>
        )}
      </div>
      {draft.status === "working" ? (
        <span className="flex shrink-0 items-center gap-1.5 font-mono text-micro text-ink-soft tabular-nums">
          <Spinner />
          {Math.round(draft.sent * 100)}%
        </span>
      ) : draft.status === "done" ? (
        <Check className="size-4 shrink-0 text-ink-soft" aria-label="Created" />
      ) : onRemove ? (
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label={`Leave out ${names}`}
          onClick={onRemove}
        >
          <X />
        </Button>
      ) : null}
    </li>
  );
}
