"use client";

import { attachAssetTo } from "@/actions/assets";
import { linkTrackAudios } from "@/actions/track-audios";
import {
  TrackAudioProvider,
  useTrackAudio,
} from "@/components/track-audio/TrackAudioContext";
import {
  VersionUploadsContext,
  type WordedVersion,
} from "@/components/track-audio/version-uploads-context";
import { VersionWordsDialog } from "@/components/track-audio/VersionWordsDialog";
import { attachPlan } from "@/components/uploads/attach-plan";
import { usePageDrop } from "@/components/uploads/page-drop";
import {
  type UploadPlan,
  useUploadQueue,
} from "@/components/uploads/use-upload-queue";
import { useProject, useProjectRole } from "@/hooks/use-project-role";
import type { TrackAudioWithAsset } from "@workspace/api/api";
import { isActionError } from "@workspace/api/lib/action-result";
import { AUDIO_ACCEPT, isAudioFileName } from "@workspace/api/lib/upload";
import { Button } from "@workspace/ui/components/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
} from "@workspace/ui/components/dialog";
import { useLatestRef } from "@workspace/ui/hooks/use-latest-ref";
import { refusedFilesMessage } from "@workspace/ui/lib/accept";
import {
  type ComponentProps,
  type PropsWithChildren,
  useCallback,
  useMemo,
  useRef,
  useState,
} from "react";
import { toast } from "sonner";

const isAudio = (file: File) => isAudioFileName(file.name);

/** The order bounces were made in, which is the order they are numbered in. */
const byFileDate = (files: readonly File[]) =>
  [...files].sort((a, b) => a.lastModified - b.lastModified);

/** Audio files let go where they could be either thing, waiting to be told. */
type Undecided = { files: File[]; attach: (files: File[]) => void };

/** What a track page shares about its versions: the one being viewed, and the
 *  ways to add another. */
export function TrackVersionsProvider({
  trackId,
  children,
  ...versions
}: ComponentProps<typeof TrackAudioProvider> & { trackId: number }) {
  return (
    <TrackAudioProvider {...versions}>
      <VersionUploadsProvider trackId={trackId}>
        {children}
      </VersionUploadsProvider>
    </TrackAudioProvider>
  );
}

/**
 * Everything that turns a file into a version of the track: the picker behind
 * "New version", a drop anywhere on the page, and the question asked when a
 * dropped audio file could as well be a stem. An upload is a version as soon as
 * it is up, and the page moves to it.
 */
export function VersionUploadsProvider({
  trackId,
  children,
}: PropsWithChildren<{ trackId: number }>) {
  const canEdit = useProjectRole()?.can("editor") ?? false;
  const { id: projectId } = useProject();
  const queue = useUploadQueue(projectId);
  const { upload } = queue;
  const { selected, commentsOpen, setSelectedAudioId } = useTrackAudio();
  const inputRef = useRef<HTMLInputElement>(null);
  const [undecided, setUndecided] = useState<Undecided | null>(null);
  const [asking, setAsking] = useState(false);
  const [editing, setEditing] = useState<WordedVersion | null>(null);
  const [wordsOpen, setWordsOpen] = useState(false);

  const page = useLatestRef({ selected, commentsOpen });
  /** The version the page last moved to by itself, which it may move on from. */
  const movedToRef = useRef<number | null>(null);

  const editWords = useCallback((version: WordedVersion) => {
    setEditing(version);
    setWordsOpen(true);
  }, []);

  // Someone listening to an older version, or writing a comment on this one,
  // is told of the new version rather than moved to it.
  const arrive = useCallback(
    (audio: TrackAudioWithAsset) => {
      const { selected, commentsOpen } = page.current;
      const following =
        !selected || selected.isPrimary || selected.id === movedToRef.current;
      if (following && !commentsOpen) {
        movedToRef.current = audio.id;
        setSelectedAudioId(audio.id);
        toast.success(`v${audio.version} added`, {
          action: { label: "Add a note", onClick: () => editWords(audio) },
        });
        return;
      }
      toast.success(`v${audio.version} added`, {
        action: {
          label: "View it",
          onClick: () => setSelectedAudioId(audio.id),
        },
      });
    },
    [page, setSelectedAudioId, editWords]
  );

  const uploadVersions = useCallback(
    (files: File[]) => {
      const refused = files.filter((file) => !isAudio(file));
      if (refused.length > 0) {
        toast.error(refusedFilesMessage(refused, AUDIO_ACCEPT));
      }
      const plan: UploadPlan = {
        finishingLabel: "ADDING VERSION",
        leaves: true,
        finish: async (asset) => {
          const attached = await attachAssetTo(asset.id, "track", trackId);
          // Already attached: the first try got this far.
          if (isActionError(attached) && attached.status !== 409) {
            return { error: attached.error };
          }
          const linked = await linkTrackAudios(trackId, [asset.id]);
          if (isActionError(linked)) return { error: linked.error };
          const audio = linked.audios.find((a) => a.assetId === asset.id);
          if (audio) arrive(audio);
          return linked.analysisJobIds[0];
        },
      };
      void upload(byFileDate(files.filter(isAudio)), plan);
    },
    [trackId, upload, arrive]
  );

  const sortFiles = useCallback(
    (files: File[], attach: (files: File[]) => void) => {
      const audio = files.filter(isAudio);
      const rest = files.filter((file) => !isAudio(file));
      if (rest.length > 0) attach(rest);
      if (audio.length > 0) {
        setUndecided({ files: audio, attach });
        setAsking(true);
      }
    },
    []
  );

  const attachHere = useCallback(
    (files: File[]) =>
      void upload(files, { ...attachPlan("track", trackId), leaves: true }),
    [upload, trackId]
  );

  usePageDrop(
    {
      label: "Drop audio to add a new version",
      onFiles: (files) => {
        const [only] = files;
        if (files.length === 1 && only && isAudio(only)) uploadVersions(files);
        else sortFiles(files, attachHere);
      },
    },
    canEdit
  );

  const value = useMemo(
    () => ({
      queue,
      openPicker: () => inputRef.current?.click(),
      uploadVersions,
      sortFiles,
      editWords,
    }),
    [queue, uploadVersions, sortFiles, editWords]
  );

  const decide = (as: "versions" | "attachments") => {
    if (undecided) {
      if (as === "versions") uploadVersions(undecided.files);
      else undecided.attach(undecided.files);
    }
    setAsking(false);
  };
  const several = (undecided?.files.length ?? 0) > 1;

  if (!canEdit) return children;

  return (
    <VersionUploadsContext value={value}>
      {children}
      <input
        ref={inputRef}
        type="file"
        accept={AUDIO_ACCEPT}
        multiple
        hidden
        aria-label="Audio files for new versions"
        onChange={(event) => {
          uploadVersions(Array.from(event.target.files ?? []));
          // Reset so the same file can be picked again.
          event.target.value = "";
        }}
      />
      <Dialog open={asking} onOpenChange={setAsking}>
        <DialogContent className="bg-paper">
          <DialogTitle>
            {several
              ? `Add ${undecided!.files.length} audio files`
              : "Add an audio file"}
          </DialogTitle>
          <DialogDescription>
            {several
              ? "Are these bounces of the whole track, or stems and references that go with it?"
              : `Is ${undecided?.files[0]?.name ?? "it"} a bounce of the whole track, or a stem or reference that goes with it?`}
          </DialogDescription>
          <DialogFooter>
            <Button variant="outline" onClick={() => decide("attachments")}>
              {several ? "Keep as attachments" : "Keep as an attachment"}
            </Button>
            <Button onClick={() => decide("versions")}>
              {several ? "Add as new versions" : "Add as a new version"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      {editing && (
        <VersionWordsDialog
          key={editing.id}
          version={editing}
          open={wordsOpen}
          onOpenChange={setWordsOpen}
        />
      )}
    </VersionUploadsContext>
  );
}
