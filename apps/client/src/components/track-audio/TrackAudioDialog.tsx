"use client";

import { deleteAsset } from "@/actions/assets";
import {
  getCandidateAudios,
  linkTrackAudios,
  unlinkTrackAudio,
} from "@/actions/track-audios";
import { useOtherUses } from "@/components/attachments/asset-uses";
import {
  useVersionUploads,
  type WordedVersion,
} from "@/components/track-audio/version-uploads-context";
import {
  audioDate,
  byNewest,
  commentsLost,
} from "@/components/track-audio/version-rows";
import { VersionBadge } from "@workspace/ui/components/version-badge";
import { VersionWordsDialog } from "@/components/track-audio/VersionWordsDialog";
import { useDeleteGate } from "@/hooks/use-delete-gate";
import { useProjectRole } from "@/hooks/use-project-role";
import { DotsVertical, Pencil, Trash, Upload, X } from "@backshelf/icons";
import type { ActionError, CandidateAudio } from "@workspace/api/api";
import { isActionError } from "@workspace/api/lib/action-result";
import { AUDIO_ACCEPT } from "@workspace/api/lib/upload";
import { Button } from "@workspace/ui/components/button";
import { ConfirmDeleteDialog } from "@workspace/ui/components/confirm-delete-dialog";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
} from "@workspace/ui/components/dialog";
import { DropZone, dropZoneLabel } from "@workspace/ui/components/drop-zone";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@workspace/ui/components/dropdown-menu";
import { useFormat } from "@workspace/ui/components/format-provider";
import { Input } from "@workspace/ui/components/input";
import { Spinner } from "@workspace/ui/components/spinner";
import { useCoarsePointer } from "@workspace/ui/hooks/use-coarse-pointer";
import { useIsMobile } from "@workspace/ui/hooks/use-mobile";
import { LABEL } from "@workspace/ui/lib/shell";
import { cn } from "@workspace/ui/lib/utils";
import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";

/** Below this many files the list is short enough to read without a filter. */
const FILTER_FROM = 8;

/** A listed file that is a version of the track. */
type VersionCandidate = CandidateAudio & {
  trackAudio: NonNullable<CandidateAudio["trackAudio"]>;
};

const isVersion = (candidate: CandidateAudio): candidate is VersionCandidate =>
  candidate.trackAudio !== null;

/**
 * The track's versions, and the other audio files on the track and its sets
 * that could become one. Every action applies as it is chosen, so there is
 * nothing to save: adding a file gives it the next number, and removing a
 * version says first which one it is and how many comments go with it.
 */
export function TrackAudioDialog({
  trackId,
  open,
  onOpenChange,
}: {
  trackId: number;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const canEdit = useProjectRole()?.can("editor") ?? false;
  const uploads = useVersionUploads();
  const isMobile = useIsMobile();
  const coarsePointer = useCoarsePointer();
  const dialogRef = useRef<HTMLDivElement>(null);
  const [candidates, setCandidates] = useState<CandidateAudio[]>([]);
  const [filter, setFilter] = useState("");
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  /** The file an action is running on. */
  const [busyId, setBusyId] = useState<number | null>(null);
  const [editing, setEditing] = useState<WordedVersion | null>(null);
  const [wordsOpen, setWordsOpen] = useState(false);

  const load = useCallback(async () => {
    setLoadError(null);
    const result = await getCandidateAudios(trackId);
    setLoading(false);
    if (isActionError(result)) {
      setLoadError(result.error);
      return;
    }
    setCandidates(result);
  }, [trackId]);

  useEffect(() => {
    // Opening the dialog starts the fetch; what it held before stays up
    // meanwhile.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (open && canEdit) void load();
  }, [open, canEdit, load]);

  const handleOpenChange = (isOpen: boolean) => {
    if (!isOpen) setFilter("");
    onOpenChange(isOpen);
  };

  /** Runs one write on a file, then reads the list again. */
  const write = async <T extends object>(
    candidate: CandidateAudio,
    failed: string,
    run: () => Promise<T | ActionError>
  ): Promise<T | null> => {
    setBusyId(candidate.id);
    const result = await run();
    setBusyId(null);
    if (isActionError(result)) {
      toast.error(`${failed}: ${result.error}`);
      return null;
    }
    void load();
    return result;
  };

  const add = async (candidate: CandidateAudio) => {
    const linked = await write(
      candidate,
      `Couldn't add ${candidate.name}`,
      () => linkTrackAudios(trackId, [candidate.id])
    );
    const audio = linked?.audios.find((a) => a.assetId === candidate.id);
    if (audio) toast.success(`Added as v${audio.version}`);
  };

  const removal = useDeleteGate<VersionCandidate>(
    "audioVersion",
    async (candidate) => {
      const { id, version } = candidate.trackAudio;
      const removed = await write(
        candidate,
        `Couldn't remove v${version}`,
        () => unlinkTrackAudio(id)
      );
      if (removed) toast.success(`v${version} removed`);
    }
  );
  const deletion = useDeleteGate<CandidateAudio>("audioVersion", (candidate) =>
    write(candidate, `Couldn't delete ${candidate.name}`, () =>
      deleteAsset(candidate.id)
    )
  );

  const otherUses = useOtherUses(
    deletion.pending?.id ?? null,
    deletion.dialog.open,
    [{ kind: "track", id: trackId }]
  );

  if (!canEdit) return null;

  const wanted = filter.trim().toLowerCase();
  const matches = candidates.filter((c) =>
    [c.name, c.trackAudio?.label, c.trackAudio?.note].some((text) =>
      text?.toLowerCase().includes(wanted)
    )
  );
  const versions = byNewest(
    matches.filter(isVersion).map((candidate) => ({
      candidate,
      version: candidate.trackAudio.version,
    }))
  );
  const others = matches.filter((c) => !isVersion(c));

  const doomedVersion = deletion.pending?.trackAudio ?? null;

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent
        ref={dialogRef}
        initialFocus={isMobile ? dialogRef : undefined}
        className="flex flex-col bg-paper sm:max-w-2xl"
      >
        <DialogTitle>Versions</DialogTitle>
        <DialogDescription>
          Every version of this track, newest first. A version keeps its number
          for good.
        </DialogDescription>

        {candidates.length >= FILTER_FROM && (
          <Input
            placeholder="Filter by name"
            aria-label="Filter by name"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
          />
        )}

        <div className="-mx-2 min-h-24 flex-1 overflow-y-auto px-2">
          {loading ? (
            <div className="flex items-center justify-center py-10">
              <Spinner />
            </div>
          ) : loadError !== null ? (
            <div
              role="alert"
              className="flex flex-wrap items-center justify-between gap-4 border border-l-2 border-rule border-l-danger bg-paper-sunk px-4 py-3.5"
            >
              <div className="flex min-w-0 flex-1 flex-col gap-1">
                <span className={cn(LABEL, "text-danger")}>LOAD FAILED</span>
                <p className="text-body font-medium text-pretty text-ink">
                  Couldn&apos;t load the versions
                </p>
                <p className="text-small text-pretty text-danger">
                  {loadError}
                </p>
              </div>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="shrink-0"
                onClick={() => void load()}
              >
                Retry
              </Button>
            </div>
          ) : matches.length === 0 ? (
            <p className="py-10 text-center text-body text-ink-soft">
              {candidates.length === 0
                ? "No versions yet. Add the first one below."
                : `Nothing here matches "${filter}".`}
            </p>
          ) : (
            <>
              <ul aria-label="Versions">
                {versions.map(({ candidate }) => (
                  <AudioFileRow
                    key={candidate.id}
                    candidate={candidate}
                    busy={busyId === candidate.id}
                  >
                    <FileMenu
                      label={`Actions for v${candidate.trackAudio.version}`}
                      disabled={busyId !== null}
                      onDelete={() => deletion.request(candidate)}
                    >
                      <DropdownMenuItem
                        onSelect={() => {
                          setEditing(candidate.trackAudio);
                          setWordsOpen(true);
                        }}
                      >
                        <Pencil />
                        Label and note…
                      </DropdownMenuItem>
                      <DropdownMenuItem
                        onSelect={() => removal.request(candidate)}
                      >
                        <X />
                        Remove version…
                      </DropdownMenuItem>
                    </FileMenu>
                  </AudioFileRow>
                ))}
              </ul>
              {others.length > 0 && (
                <section className="mt-5">
                  <h3 className={cn(LABEL, "pl-3 text-ink-soft")}>
                    Other audio files on this track and its sets
                  </h3>
                  <ul className="mt-1.5">
                    {others.map((candidate) => (
                      <AudioFileRow
                        key={candidate.id}
                        candidate={candidate}
                        busy={busyId === candidate.id}
                      >
                        <Button
                          variant="outline"
                          size="sm"
                          className="shrink-0"
                          disabled={busyId !== null}
                          aria-label={`Add as version: ${candidate.name}`}
                          onClick={() => void add(candidate)}
                        >
                          Add as version
                        </Button>
                        <FileMenu
                          label={`Actions for ${candidate.name}`}
                          disabled={busyId !== null}
                          onDelete={() => deletion.request(candidate)}
                        />
                      </AudioFileRow>
                    ))}
                  </ul>
                </section>
              )}
            </>
          )}
        </div>

        {uploads && (
          <DropZone
            // The page shows the upload and moves to the version it makes.
            onFiles={(files) => {
              handleOpenChange(false);
              uploads.uploadVersions(files);
            }}
            accept={AUDIO_ACCEPT}
            multiple
            className="p-5 text-center text-small"
          >
            <span className={cn(dropZoneLabel, "block")}>
              <Upload className="mr-1 inline size-4 align-[-2px]" />
              {coarsePointer ? "Upload a new version" : "Drop a new version"}
            </span>
            {!coarsePointer && (
              <span className="mt-1.5 block">or click to browse</span>
            )}
          </DropZone>
        )}

        <DialogFooter>
          <Button onClick={() => handleOpenChange(false)}>Done</Button>
        </DialogFooter>
        {/* Inside the popup, so each nests in this dialog rather than reading
            as a press outside it. */}
        <ConfirmDeleteDialog
          {...removal.dialog}
          title={`Remove v${removal.pending?.trackAudio.version ?? ""}?`}
          description={
            removal.pending
              ? `${commentsLost(removal.pending.trackAudio)}${removal.pending.name} stays with this track's attachments, and no other version takes the number.`
              : undefined
          }
          confirmLabel="Remove version"
        />
        <ConfirmDeleteDialog
          {...deletion.dialog}
          title={`Delete ${deletion.pending?.name ?? "this file"}?`}
          description={
            doomedVersion
              ? `This is v${doomedVersion.version}. ${commentsLost(doomedVersion)}${otherUses}`
              : otherUses
          }
          confirmLabel="Delete file"
        />
        {editing && (
          <VersionWordsDialog
            key={editing.id}
            version={editing}
            open={wordsOpen}
            onOpenChange={setWordsOpen}
            onSaved={() => void load()}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

/** One audio file: its number when it is a version, its name and words, and what can be done with it. */
function AudioFileRow({
  candidate,
  busy,
  children,
}: {
  candidate: CandidateAudio;
  busy: boolean;
  children: React.ReactNode;
}) {
  const format = useFormat();
  const { trackAudio } = candidate;
  return (
    <li
      className="flex items-center gap-3 border-b border-rule py-2 pr-1 pl-3"
      aria-busy={busy || undefined}
    >
      {trackAudio && <VersionBadge version={trackAudio.version} />}
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="truncate text-body" title={candidate.name}>
          {candidate.name}
        </span>
        {(trackAudio?.label || trackAudio?.note) && (
          <span className="text-small text-pretty [overflow-wrap:anywhere] text-ink-soft">
            {trackAudio.label && (
              <strong className="font-medium text-ink">
                {trackAudio.label}
              </strong>
            )}
            {trackAudio.label && trackAudio.note && ": "}
            {trackAudio.note}
          </span>
        )}
        <span className="font-mono text-micro text-ink-soft tabular-nums">
          {format.bytes(candidate.size)} · {format.date(audioDate(candidate))}
          {trackAudio?.isPrimary && " · Primary"}
        </span>
      </div>
      {busy && <Spinner />}
      {children}
    </li>
  );
}

function FileMenu({
  label,
  disabled,
  onDelete,
  children,
}: {
  label: string;
  disabled: boolean;
  onDelete: () => void;
  children?: React.ReactNode;
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="icon-sm"
          className="shrink-0 text-ink-soft"
          aria-label={label}
          disabled={disabled}
        >
          <DotsVertical />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {children}
        {children && <DropdownMenuSeparator />}
        <DropdownMenuItem variant="destructive" onSelect={onDelete}>
          <Trash />
          Delete file…
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
