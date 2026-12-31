"use client";

import { useEntityKey } from "@/components/commands/entity-surface";
import { AudioLoadErrorNotice } from "@/components/music-player/AudioLoadErrorNotice";
import { PlayAffordance } from "@/components/music-player/PlayAffordance";
import { trackAudioToPlayable } from "@/components/music-player/play-track";
import {
  hearsCompared,
  marksOnPlayerClock,
} from "@/components/music-player/audible-side";
import {
  useCompare,
  useCurrentAssetId,
  useHeardOffset,
  useIsPlaying,
  useLoadError,
  useMusicPlayerStore,
  usePlayerActions,
} from "@/components/music-player/player-hooks";
import type { MusicPlayerTrack } from "@/components/music-player/types";
import { useCopyText } from "@/components/copy-text/CopyTextProvider";
import { versionHref } from "@/lib/comment-href";
import { useProjectRole } from "@/hooks/use-project-role";
import { usePlayback } from "@/components/music-player/use-playback";
import { TrackArrangement } from "@/components/session/SessionArrangement";
import { AudioAnalysisWatcher } from "@/components/track-audio/AudioAnalysisWatcher";
import {
  AudioCommentPanel,
  KEEPS_COMMENTS_OPEN,
} from "@/components/track-audio/AudioCommentPanel";
import {
  AudioCompareControls,
  CompareChangeStrip,
} from "@/components/track-audio/AudioCompareControls";
import { DuplicateFlag } from "@/components/track-audio/DuplicateFlag";
import { FromCommitLink } from "@/components/track-audio/FromCommitLink";
import { LoudnessLabel } from "@/components/track-audio/LoudnessLabel";
import { MeasureStack } from "@/components/track-audio/MeasureStack";
import { NewerCommitsLink } from "@/components/track-audio/NewerCommitsLink";
import { useTrackAudio } from "@/components/track-audio/TrackAudioContext";
import { TrackAudioDialog } from "@/components/track-audio/TrackAudioDialog";
import { TrackAudioDropdown } from "@/components/track-audio/TrackAudioDropdown";
import { VersionBadge } from "@workspace/ui/components/version-badge";
import { WaveformMenu } from "@/components/track-audio/WaveformMenu";
import {
  AUDIO_PILL,
  VERSION_CHEVRON,
  VERSION_TRIGGER,
} from "@/components/track-audio/audio-ui";
import { useTrackAudioMeasure } from "@/components/track-audio/measures";
import { useSelectedStrips } from "@/components/track-audio/use-selected-strips";
import { swapVersion } from "@/components/track-audio/use-version-switch";
import {
  audioDate,
  duplicateOfVersion,
} from "@/components/track-audio/version-rows";
import { useLinkedMoment } from "@/components/track-audio/use-linked-moment";
import { useVersionUploads } from "@/components/track-audio/version-uploads-context";
import { ShareDialog } from "@/components/sharing/ShareDialog";
import { TrackWaveform } from "@/components/track/TrackWaveform";
import { DownloadAssetDialog } from "@/components/uploads/DownloadAssetDialog";
import { UploadRows } from "@/components/uploads/use-upload-queue";
import { useVisualsPolicy } from "@/lib/policies/provider";
import {
  ChevronRight,
  DotsVertical,
  Download as DownloadIcon,
  Link as LinkIcon,
  PinFilled,
  Upload,
  Users,
} from "@backshelf/icons";
import type { TrackAudioWithAsset } from "@workspace/api/api";
import { AUDIO_ACCEPT } from "@workspace/api/lib/upload";
import { DropZone } from "@workspace/ui/components/drop-zone";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@workspace/ui/components/dropdown-menu";
import { useFormat } from "@workspace/ui/components/format-provider";
import { HeightReveal } from "@workspace/ui/components/height-reveal";
import { useArrival } from "@workspace/ui/components/motion/arrival";
import { m } from "@workspace/ui/lib/motion";
import { cn } from "@workspace/ui/lib/utils";
import { peakCeiling } from "@workspace/ui/lib/waveform-bars";
import { useCallback, useMemo, useState } from "react";

/** A stable empty array, so a version with no peaks yet does not hand
 *  `peakCeiling`'s memo a fresh reference every render. */
const NO_PEAKS: number[] = [];

function VersionOverflowMenu({
  trackId,
  title,
  playable,
  link,
  canEdit,
  onUpload,
  onEditWords,
  onShare,
  onManage,
}: {
  trackId: number;
  title: string;
  playable: MusicPlayerTrack;
  /** The version being shown, and its own address. */
  link: { version: number; href: string };
  canEdit: boolean;
  onUpload?: () => void;
  onEditWords?: () => void;
  onShare: () => void;
  onManage: () => void;
}) {
  const { queueNext, queueLast } = usePlayback({
    kind: "track",
    id: trackId,
    title,
    playable,
  });
  const [downloadOpen, setDownloadOpen] = useState(false);
  const copyText = useCopyText();

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            aria-label="More version actions"
            className={cn(
              AUDIO_PILL,
              "size-7 justify-center px-0 coarse:min-h-11 coarse:min-w-11"
            )}
          >
            <DotsVertical aria-hidden />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-auto">
          {onUpload && (
            <>
              <DropdownMenuItem onSelect={onUpload}>
                <Upload aria-hidden />
                Upload new version…
              </DropdownMenuItem>
              <DropdownMenuSeparator />
            </>
          )}
          <DropdownMenuItem onSelect={() => void queueNext()}>
            Play next
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => void queueLast()}>
            Add to queue
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem
            onSelect={() =>
              void copyText(
                new URL(link.href, window.location.origin).toString(),
                { success: "Link copied" }
              )
            }
          >
            <LinkIcon aria-hidden />
            Copy link to v{link.version}
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => setDownloadOpen(true)}>
            <DownloadIcon aria-hidden />
            Download
          </DropdownMenuItem>
          {canEdit && (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={onShare}>
                <Users aria-hidden />
                Share
              </DropdownMenuItem>
              {onEditWords && (
                <DropdownMenuItem onSelect={onEditWords}>
                  Label and note…
                </DropdownMenuItem>
              )}
              <DropdownMenuItem onSelect={onManage}>
                Manage versions…
              </DropdownMenuItem>
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      <DownloadAssetDialog
        assetId={playable.asset.id}
        assetPath={playable.asset.assetPath}
        fileName={playable.asset.name}
        open={downloadOpen}
        onOpenChange={setDownloadOpen}
      />
    </>
  );
}

export function TrackAudioSection({
  trackId,
  title,
  artists,
  hasSets = false,
}: {
  trackId: number;
  title: string;
  artists: string[];
  /** Whether the track has a set, whose arrangement stands in for audio. */
  hasSets?: boolean;
}) {
  const canEdit = useProjectRole()?.can("editor") ?? false;
  const [manageOpen, setManageOpen] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const uploads = useVersionUploads();
  const format = useFormat();
  useEntityKey("upload", () => uploads?.openPicker(), uploads !== null);

  const store = useMusicPlayerStore();
  const { playAt, endCompare, swapCompare, retry } = usePlayerActions();
  const currentAssetId = useCurrentAssetId();
  const isPlaying = useIsPlaying();
  const loadError = useLoadError();
  const compare = useCompare();

  const {
    audios,
    primaryAudio,
    picked,
    selected,
    setSelectedAudioId,
    commentMarks,
    scrollToComment,
    setCommentsOpen,
  } = useTrackAudio();

  const viewingHistory = !!selected && !selected.isPrimary;

  // The player holds one comparison app-wide; this section shows it only when
  // its A side is the version picked here. `selected` is then whichever side
  // is heard, so all that names or measures a version follows the sound, while
  // the wave and its clock stay on A's timeline.
  const comparing =
    compare && picked && currentAssetId === picked.assetId ? compare : null;
  const offset = useHeardOffset();

  const peaksA =
    useTrackAudioMeasure<number[]>(picked?.id ?? null, "peaks") ?? NO_PEAKS;
  const peaksB =
    useTrackAudioMeasure<number[]>(
      comparing?.b.trackAudio?.id ?? null,
      "peaks"
    ) ?? NO_PEAKS;
  const scale = useMemo(() => peakCeiling(peaksA, peaksB), [peaksA, peaksB]);
  // The playhead runs along whichever side is audible; the other stays behind.
  const hearingB = hearsCompared(comparing);

  const toPlayable = useCallback(
    (audio: TrackAudioWithAsset): MusicPlayerTrack =>
      trackAudioToPlayable({ trackId, title, artists }, audio),
    [title, artists, trackId]
  );

  const selectedPlayable = selected ? toPlayable(selected) : null;
  const pickedPlayable = picked ? toPlayable(picked) : null;

  // The strips read the version's own known duration rather than the
  // player's live one, so they draw whether or not this version is playing.
  const durationMs = selected?.durationMs ?? 0;
  const durationSeconds = durationMs / 1000;
  const pickedSeconds = (picked?.durationMs ?? 0) / 1000;
  const isActiveAsset = !!picked && currentAssetId === picked.assetId;
  const failed =
    !!picked && loadError !== null && loadError.assetId === picked.assetId;
  const waveMarks = useMemo(
    () => marksOnPlayerClock(commentMarks, hearingB ? offset : 0),
    [commentMarks, hearingB, offset]
  );

  // Following a timecode seeks when this version is already loaded, or starts
  // playback at that moment when another (or no) track is loaded.
  const handleCommentSeek = useCallback(
    (positionMs: number) => {
      const at = positionMs / 1000;
      if (isActiveAsset) store.actions.seek(Math.max(0, at - offset));
      else if (selectedPlayable) playAt(selectedPlayable, at);
    },
    [isActiveAsset, store, offset, selectedPlayable, playAt]
  );

  // Clicking a pin opens the panel, scrolls to the thread, and moves playback
  // to that moment (starting playback if the version was idle).
  const handleMarkerClick = useCallback(
    (ids: number[]) => {
      const first = ids[0];
      if (first === undefined) return;

      const mark = commentMarks.find((candidate) => candidate.id === first);
      if (mark) handleCommentSeek(mark.positionMs);

      setCommentsOpen(true);
      scrollToComment(first);
    },
    [commentMarks, handleCommentSeek, setCommentsOpen, scrollToComment]
  );

  useLinkedMoment(selectedPlayable, selected?.version);

  const getSeconds = useCallback(
    () => (isActiveAsset ? store.getProgress() + offset : 0),
    [isActiveAsset, store, offset]
  );
  // Scrubbing a strip is worth following before anything is playing, so this
  // goes through `playAt` whether or not the version is the loaded one: it
  // seeks and starts there rather than only moving a playhead nobody is on.
  const seekTo = useCallback(
    (seconds: number) => {
      if (selectedPlayable) playAt(selectedPlayable, seconds);
    },
    [selectedPlayable, playAt]
  );

  // The version immediately behind the one shown, if the page knows of one:
  // what `ChangeStrip`'s consecutive diff compares against.
  const previousAudio =
    selected == null
      ? null
      : (audios
          .filter((audio) => audio.version < selected.version)
          .sort((a, b) => b.version - a.version)[0] ?? null);
  const previousAudioId = previousAudio?.id ?? null;
  const previousVersion = previousAudio?.version ?? null;

  const {
    strips: selectedStrips,
    toggle: toggleStrip,
    clear: clearStrips,
    look: lookAtStrips,
  } = useSelectedStrips();
  const [analysisOpen, setAnalysisOpen] = useState(
    () => selectedStrips.length > 0
  );
  const { waveformHeight } = useVisualsPolicy();

  const duplicateVersion = selected
    ? duplicateOfVersion(selected.duplicateOfId, audios)
    : null;

  // Ending on B leaves B playing as the current track, so the section follows
  // it to that version rather than showing A beside a playhead it no longer has.
  const handleEndCompare = useCallback(() => {
    const kept = comparing?.phase === "ready" && comparing.active === "b";
    const bId = comparing?.b.trackAudio?.id;
    endCompare();
    if (kept && bId != null) setSelectedAudioId(bId);
  }, [comparing, endCompare, setSelectedAudioId]);

  const handleSelect = useCallback(
    (audioId: number) => {
      // Either side of a comparison is already playing in step: hear it.
      if (
        comparing?.phase === "ready" &&
        [picked?.id, comparing.b.trackAudio?.id].includes(audioId)
      ) {
        if (audioId !== selected?.id) swapCompare();
        return;
      }
      if (comparing) endCompare();
      setSelectedAudioId(audioId);
      const next = audios.find((audio) => audio.id === audioId);
      if (!next) return;
      const wasActive =
        isPlaying &&
        currentAssetId !== null &&
        currentAssetId === picked?.assetId;
      if (wasActive && next.assetId !== picked?.assetId && selectedPlayable) {
        playAt(swapVersion(selectedPlayable, next), store.getProgress());
      }
    },
    [
      comparing,
      endCompare,
      audios,
      setSelectedAudioId,
      isPlaying,
      currentAssetId,
      picked,
      selected?.id,
      swapCompare,
      selectedPlayable,
      playAt,
      store,
    ]
  );

  return (
    <m.div {...useArrival("audio")} className="group/track-play mt-7">
      {selected && selectedPlayable && picked && pickedPlayable ? (
        <>
          <div
            {...KEEPS_COMMENTS_OPEN}
            className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-2.5"
          >
            <PlayAffordance
              kind="track"
              id={trackId}
              title={title}
              playable={pickedPlayable}
              hero
              hideMenu
            />
            <div className="min-w-0 [&>*]:w-full">
              {failed ? (
                <AudioLoadErrorNotice
                  variant={"inline"}
                  onRetry={retry}
                  className={waveformHeight === "lg" ? "h-20" : "h-12"}
                />
              ) : (
                <WaveformMenu
                  projectId={selected.asset.projectId}
                  trackId={trackId}
                  version={selected.version}
                  durationSeconds={pickedSeconds}
                  offsetSeconds={hearingB ? offset : 0}
                  getSeconds={getSeconds}
                >
                  <TrackWaveform
                    assetId={picked.assetId}
                    playerTrack={pickedPlayable}
                    peaks={hearingB ? peaksB : peaksA}
                    comparePeaks={hearingB ? peaksA : peaksB}
                    scale={scale}
                    durationSeconds={pickedSeconds}
                    size={waveformHeight}
                    commentMarks={waveMarks}
                    onMarkerClick={handleMarkerClick}
                  />
                </WaveformMenu>
              )}
            </div>

            {comparing && (
              <div className="col-start-2 mt-2 min-w-0">
                <CompareChangeStrip
                  comparing={comparing}
                  durationSeconds={pickedSeconds}
                />
              </div>
            )}
          </div>

          <div className="mt-2.5 flex flex-col gap-1.5 border-t border-rule pt-2.5 text-micro text-ink-soft">
            <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
              <div className="flex max-w-full min-w-0 flex-[1_1_20rem] flex-wrap items-center gap-x-2 gap-y-1 font-mono phone:flex-none phone:basis-full">
                <TrackAudioDropdown
                  audios={audios}
                  selectedAudioId={selected.id}
                  onSelect={handleSelect}
                  onUpload={uploads?.openPicker}
                  onManage={canEdit ? () => setManageOpen(true) : undefined}
                >
                  <button
                    type="button"
                    className={cn(
                      VERSION_TRIGGER,
                      "group max-w-full shrink phone:min-w-0"
                    )}
                    aria-label={`${selected.version == null ? "—" : `v${selected.version}`} ${selected.asset.name} — Choose a version`}
                  >
                    <ChevronRight className={VERSION_CHEVRON} />
                    <VersionBadge version={selected.version} active />{" "}
                    <span
                      title={selected.asset.name}
                      className="max-w-80 min-w-28 truncate text-left phone:hidden"
                    >
                      {selected.asset.name}
                    </span>
                  </button>
                </TrackAudioDropdown>
                <span className="shrink-0 whitespace-nowrap text-ink-soft tabular-nums">
                  {format.date(audioDate(selected.asset))}
                </span>

                {selected.isPrimary && selected.primaryPinned && (
                  <span
                    role="img"
                    title="Pinned as primary — newer bounces will not replace it"
                    aria-label="Pinned as primary"
                    className="inline-flex shrink-0 items-center text-ink-soft"
                  >
                    <PinFilled className="size-3" aria-hidden />
                  </span>
                )}

                {duplicateVersion != null && (
                  <DuplicateFlag
                    version={duplicateVersion}
                    className="flex-none"
                  />
                )}

                <span
                  aria-hidden="true"
                  className="shrink-0 text-rule-strong phone:hidden"
                >
                  /
                </span>

                <span className="shrink-0">
                  <LoudnessLabel audio={selected} />
                </span>

                {selected.analysisOutstanding && (
                  <AudioAnalysisWatcher key={selected.id} eachJob />
                )}

                {viewingHistory && primaryAudio && (
                  <button
                    type="button"
                    className={cn(AUDIO_PILL, "shrink-0")}
                    onClick={() => handleSelect(primaryAudio.id)}
                  >
                    Back to primary
                  </button>
                )}
              </div>

              <div className="flex shrink-0 items-center gap-1.5 border-l border-rule pl-3 phone:max-w-full phone:min-w-0 phone:shrink phone:flex-wrap phone:border-l-0 phone:pl-0">
                {uploads && (
                  <button
                    type="button"
                    onClick={uploads.openPicker}
                    className={cn(AUDIO_PILL, "whitespace-nowrap")}
                  >
                    <Upload aria-hidden />
                    New version
                  </button>
                )}
                {durationMs > 0 && (
                  <button
                    type="button"
                    aria-expanded={analysisOpen}
                    onClick={() => {
                      if (!analysisOpen) lookAtStrips();
                      setAnalysisOpen(!analysisOpen);
                    }}
                    className={cn(
                      AUDIO_PILL,
                      analysisOpen && "border-ink-faint text-ink"
                    )}
                  >
                    {(analysisOpen || selectedStrips.length > 0) && (
                      <i aria-hidden className="size-1.5 rounded-full bg-art" />
                    )}
                    <span>Analysis</span>
                    {selectedStrips.length > 0 && (
                      <span className="text-ink-faint tabular-nums">
                        {selectedStrips.length}
                      </span>
                    )}
                  </button>
                )}

                <AudioCompareControls
                  audios={audios}
                  selected={picked}
                  toPlayable={toPlayable}
                  comparing={comparing}
                  onEnd={handleEndCompare}
                />
                <AudioCommentPanel
                  trackId={trackId}
                  onSeek={handleCommentSeek}
                  onSelectVersion={handleSelect}
                />
                <VersionOverflowMenu
                  trackId={trackId}
                  title={title}
                  playable={selectedPlayable}
                  link={{
                    version: selected.version,
                    href: versionHref(
                      selected.asset.projectId,
                      trackId,
                      selected.version
                    ),
                  }}
                  canEdit={canEdit}
                  onUpload={uploads?.openPicker}
                  onEditWords={
                    uploads ? () => uploads.editWords(selected) : undefined
                  }
                  onShare={() => setShareOpen(true)}
                  onManage={() => setManageOpen(true)}
                />
              </div>
            </div>

            {(selected.label || selected.note) && (
              <p className="max-w-[72ch] text-small text-pretty [overflow-wrap:anywhere] text-ink-soft">
                {selected.label && (
                  <strong className="font-medium text-ink">
                    {selected.label}
                  </strong>
                )}
                {selected.label && selected.note && ": "}
                {selected.note}
              </p>
            )}

            {selected.bouncedFrom && (
              <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1 font-mono text-micro text-ink-soft/85">
                <FromCommitLink audio={selected} trackId={trackId} />
                <NewerCommitsLink audio={selected} trackId={trackId} />
              </div>
            )}
          </div>

          {durationMs > 0 && (
            <HeightReveal open={analysisOpen}>
              <MeasureStack
                trackAudioId={selected.id}
                previousAudioId={previousAudioId}
                previousVersion={previousVersion}
                durationSeconds={durationSeconds}
                spectrogramKey={selected.spectrogramKey}
                selectedIds={selectedStrips}
                onToggle={toggleStrip}
                onClear={clearStrips}
                getSeconds={getSeconds}
                onSeek={seekTo}
                live={isActiveAsset}
              />
            </HeightReveal>
          )}
        </>
      ) : (
        <>
          {hasSets && audios.length === 0 && (
            <TrackArrangement key={trackId} trackId={trackId} />
          )}
          {uploads && (
            <DropZone
              onFiles={uploads.uploadVersions}
              accept={AUDIO_ACCEPT}
              multiple

              className={cn(
                "group flex w-full items-center justify-between gap-4 rounded-sm",
                "border-[color-mix(in_oklab,var(--ink)_24%,transparent)]",
                "bg-[color-mix(in_oklab,var(--paper)_42%,transparent)] px-4 py-3.5 text-left backdrop-blur-xs"
              )}
            >
              <span className="flex min-w-0 items-center gap-3">
                <span className="flex size-9 shrink-0 items-center justify-center rounded-sm border border-rule-strong bg-paper-sunk/70 text-ink-soft motion-ink group-hover:border-art/60 group-hover:text-ink">
                  <Upload className="size-4" aria-hidden />
                </span>
                <span className="min-w-0">
                  <span className="block text-small font-medium text-ink">
                    Drop the first version here, or choose a file
                  </span>
                  <span className="block truncate font-mono text-micro text-ink-soft">
                    WAV · FLAC · MP3 · AIFF · M4A · AAC · OGG
                  </span>
                </span>
              </span>
              <span className="inline-flex h-7 shrink-0 items-center gap-1.5 rounded-sm border border-rule-strong px-2.5 font-mono text-micro text-ink-soft motion-ink group-hover:border-ink-faint group-hover:text-ink phone:hidden">
                Upload
              </span>
            </DropZone>
          )}
        </>
      )}

      {/* One place whichever branch is above, so a row that is following its
          analysis is not remounted when the first version arrives. */}
      {uploads && <UploadRows queue={uploads.queue} className="mt-3" />}

      {canEdit && (
        <>
          <TrackAudioDialog
            trackId={trackId}
            open={manageOpen}
            onOpenChange={setManageOpen}
          />
          <ShareDialog
            entityType="track"
            entityId={trackId}
            version={
              selected ? { trackId, trackAudioId: selected.id } : undefined
            }
            open={shareOpen}
            onOpenChange={setShareOpen}
          />
        </>
      )}
    </m.div>
  );
}
