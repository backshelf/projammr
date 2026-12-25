"use client";

import { attachAssetTo, deleteAsset } from "@/actions/assets";
import {
  getCandidateAudios,
  linkTrackAudios,
  unlinkTrackAudio,
} from "@/actions/track-audios";
import { FileUploader } from "@/components/uploads/FileUploader";
import { VersionBadge } from "@/components/track-audio/VersionBadge";
import { useDeleteGate } from "@/hooks/use-delete-gate";
import { useProjectRole } from "@/hooks/use-project-role";
import { useFormat } from "@workspace/ui/components/format-provider";
import { Square, SquareCheckFilled, Trash } from "@backshelf/icons";
import type { CandidateAudio } from "@workspace/api/api";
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
import { Input } from "@workspace/ui/components/input";
import { Separator } from "@workspace/ui/components/separator";
import { Spinner } from "@workspace/ui/components/spinner";
import { useIsMobile } from "@workspace/ui/hooks/use-mobile";
import { LABEL } from "@workspace/ui/lib/shell";
import { cn } from "@workspace/ui/lib/utils";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";

/**
 * When the file came from a scanned folder its own creation date is what the
 * musician recognises; the asset row's date is just when it reached the app.
 */
const audioDate = (asset: CandidateAudio) =>
  new Date(asset.localFileCreatedAt ?? asset.createdAt);

export function TrackAudioDialog({
  trackId,
  open,
  onOpenChange,
}: {
  trackId: number;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const projectRole = useProjectRole();
  const canEdit = projectRole?.can?.("editor") ?? false;
  const isMobile = useIsMobile();
  const dialogRef = useRef<HTMLDivElement>(null);
  const format = useFormat();
  const [candidates, setCandidates] = useState<CandidateAudio[]>([]);
  const [checked, setChecked] = useState<Set<number>>(() => new Set());
  const [filter, setFilter] = useState("");
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [deletingId, setDeletingId] = useState<number | null>(null);
  const attachedAssetKeysRef = useRef<Set<string>>(new Set());

  const load = useCallback(
    async (options?: { preserveChecked?: boolean; mergeIds?: number[] }) => {
      setLoading(true);
      setLoadError(null);
      const result = await getCandidateAudios(trackId);
      if (isActionError(result)) {
        setLoadError(result.error);
        toast.error(`Couldn't load audio files: ${result.error}`);
        setLoading(false);
        return;
      }

      const byNewest = [...result].sort(
        (a, b) => audioDate(b).getTime() - audioDate(a).getTime()
      );
      const validIds = new Set(byNewest.map((c) => c.id));
      setCandidates(byNewest);
      if (options?.preserveChecked) {
        setChecked((prev) => {
          const next = new Set<number>();
          for (const id of prev) {
            if (validIds.has(id)) next.add(id);
          }
          for (const id of options.mergeIds ?? []) {
            if (validIds.has(id)) next.add(id);
          }
          return next;
        });
      } else {
        setChecked(
          new Set(byNewest.filter((c) => c.trackAudio).map((c) => c.id))
        );
      }
      setLoading(false);
    },
    [trackId]
  );

  useEffect(() => {
    // Opening the dialog starts the fetch; the synchronous part is the loading
    // flag the dialog renders while it is in flight.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (open && canEdit) load();
  }, [open, canEdit, load]);

  const visible = useMemo(() => {
    const q = filter.trim().toLowerCase();
    if (!q) return candidates;
    return candidates.filter((c) => c.name.toLowerCase().includes(q));
  }, [candidates, filter]);

  const toggle = (assetId: number) =>
    setChecked((prev) => {
      const next = new Set(prev);
      if (next.has(assetId)) next.delete(assetId);
      else next.add(assetId);
      return next;
    });

  const handleOpenChange = (isOpen: boolean) => {
    if (!isOpen) {
      setFilter("");
      attachedAssetKeysRef.current.clear();
    }
    onOpenChange(isOpen);
  };

  const remove = async (candidate: CandidateAudio) => {
    setDeletingId(candidate.id);
    const result = await deleteAsset(candidate.id);
    if (isActionError(result)) {
      toast.error(`Couldn't delete ${candidate.name}: ${result.error}`);
      setDeletingId(null);
      return;
    }
    setDeletingId(null);
    await load({ preserveChecked: true });
  };
  const deletion = useDeleteGate<CandidateAudio>("audioVersion", remove);

  const save = async () => {
    setSaving(true);

    const unlinked = candidates.filter(
      (c) => c.trackAudio && !checked.has(c.id)
    );
    const toLink = candidates
      .filter((c) => checked.has(c.id) && !c.trackAudio)
      .map((c) => c.id);

    let unlinkedAny = false;
    for (const candidate of unlinked) {
      const result = await unlinkTrackAudio(candidate.trackAudio!.id);
      if (isActionError(result)) {
        toast.error(`Couldn't remove ${candidate.name}: ${result.error}`);
        if (unlinkedAny) await load({ preserveChecked: true });
        setSaving(false);
        return;
      }
      unlinkedAny = true;
    }

    if (toLink.length > 0) {
      const result = await linkTrackAudios(trackId, toLink);
      if (isActionError(result)) {
        toast.error(`Couldn't add versions: ${result.error}`);
        if (unlinkedAny) await load({ preserveChecked: true });
        setSaving(false);
        return;
      }
    }

    setSaving(false);
    handleOpenChange(false);
  };

  const linkedCount = checked.size;
  if (!canEdit) return null;

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent
        ref={dialogRef}
        initialFocus={isMobile ? dialogRef : undefined}
        className="flex flex-col bg-paper sm:max-w-2xl"
      >
        <DialogTitle>Track audios</DialogTitle>
        <DialogDescription>
          Every audio file on this track and its sessions. Check the ones that
          are versions of this track.
        </DialogDescription>

        <Input
          placeholder="Filter by filename"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
          disabled={loadError !== null}
          // Never auto-focus on phone so opening the dialog does not force the
          // virtual keyboard up before the user sees the audio list.
          autoFocus={!isMobile}
        />

        <div className="-mx-2 min-h-40 flex-1 overflow-y-auto px-2">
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
                  Couldn&apos;t load audio files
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
          ) : visible.length === 0 ? (
            <p className="py-10 text-center text-body text-ink-soft">
              {candidates.length === 0
                ? "No audio files on this track or its sessions yet. Upload one below."
                : `No filenames match "${filter}".`}
            </p>
          ) : (
            <ul>
              {visible.map((candidate) => {
                const isChecked = checked.has(candidate.id);
                return (
                  <li
                    key={candidate.id}
                    className={cn(
                      "flex items-center border-l-2 motion-ink",
                      isChecked ? "border-l-foreground" : "border-l-transparent"
                    )}
                  >
                    <button
                      type="button"
                      role="checkbox"
                      aria-checked={isChecked}
                      onClick={() => toggle(candidate.id)}
                      className={cn(
                        "flex min-w-0 flex-1 items-center gap-3 py-2 pr-2 pl-3 text-left motion-ink",
                        "hover:bg-ink/4 focus-visible:ring-2 focus-visible:ring-art focus-visible:outline-hidden"
                      )}
                    >
                      {isChecked ? (
                        <SquareCheckFilled className="size-4 shrink-0" />
                      ) : (
                        <Square className="size-4 shrink-0 text-ink-soft" />
                      )}
                      <VersionBadge
                        version={candidate.trackAudio?.version ?? null}
                      />
                      <span className="flex min-w-0 flex-1 flex-col sm:flex-row sm:items-center sm:gap-3">
                        <span
                          className="min-w-0 truncate text-body sm:flex-1"
                          title={candidate.name}
                        >
                          {candidate.name}
                        </span>
                        <span className="max-w-full truncate font-mono text-small text-ink-soft tabular-nums sm:max-w-none sm:shrink-0">
                          {format.bytes(candidate.size)} ·{" "}
                          {format.date(audioDate(candidate))}
                        </span>
                      </span>
                    </button>
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      className="mr-1 shrink-0 text-ink-soft hover:text-danger"
                      aria-label={`Delete ${candidate.name}`}
                      disabled={deletingId !== null}
                      onClick={() => deletion.request(candidate)}
                    >
                      {deletingId === candidate.id ? <Spinner /> : <Trash />}
                    </Button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        <Separator />

        <FileUploader
          attachTo="track"
          parentId={trackId}
          accept={AUDIO_ACCEPT}
          prompt="Drop a bounce"
          onUploaded={async (asset) => {
            const attachKey = `${trackId}:${asset.id}`;
            if (!attachedAssetKeysRef.current.has(attachKey)) {
              const attached = await attachAssetTo(asset.id, "track", trackId);
              if (isActionError(attached) && attached.status !== 409) {
                toast.error(`Couldn't attach ${asset.name}: ${attached.error}`);
                return { error: attached.error };
              }
              attachedAssetKeysRef.current.add(attachKey);
            }

            const result = await linkTrackAudios(trackId, [asset.id]);
            if (isActionError(result)) {
              toast.error(`Couldn't add ${asset.name}: ${result.error}`);
              return { error: result.error };
            }
            await load({ preserveChecked: true, mergeIds: [asset.id] });
            return result.analysisJobIds[0];
          }}
        />

        <DialogFooter showCloseButton>
          <Button
            onClick={save}
            disabled={loading || saving || loadError !== null}
          >
            {saving
              ? "Saving…"
              : `Save ${linkedCount} version${linkedCount === 1 ? "" : "s"}`}
          </Button>
        </DialogFooter>
        {/* Inside the popup, so the confirm nests in this dialog rather than
            reading as a press outside it. */}
        <ConfirmDeleteDialog
          {...deletion.dialog}
          title={`Delete ${deletion.pending?.name ?? "this file"}?`}
          description={
            deletion.pending?.trackAudio
              ? `The file comes off everything it is attached to, and version ${deletion.pending.trackAudio.version} of this track goes with it.`
              : "The file comes off everything it is attached to."
          }
          confirmLabel="Delete file"
        />
      </DialogContent>
    </Dialog>
  );
}
