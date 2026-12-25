"use client";

import { NOW_PLAYING_SCOPE } from "@/components/commands/define";
import { TRACK_AUDIO_SCOPE } from "@/components/commands/lab";
import { useCommandScope } from "@/components/commands/provider";
import { ArtField } from "@/components/music-player/ArtField";
import { AudioLoadErrorNotice } from "@/components/music-player/AudioLoadErrorNotice";
import { CoverMorph } from "@/components/music-player/CoverMorph";
import { useIsMobile } from "@workspace/ui/hooks/use-mobile";
import { CurrentTrackRow } from "@/components/music-player/CurrentTrackRow";
import { useNowPlaying } from "@/components/music-player/now-playing-context";
import { ownerRoute } from "@/components/music-player/owners";
import {
  useAnalyser,
  useAnalysis,
  useCompare,
  useCurrentArt,
  useCurrentTrack,
  useHeardOffset,
  useHeardTrack,
  useIsPlaying,
  useLabAltering,
  useLoadError,
  usePlayerActions,
  usePlayerPrefs,
  useQueueOrigin,
  useRouted,
  useRoutedNotice,
  useUpcoming,
  useVolumeControllable,
  type RoutedNoticeReason,
} from "@/components/music-player/player-hooks";
import { marksOnPlayerClock } from "@/components/music-player/audible-side";
import { LabStrip } from "@/components/music-player/LabStrip";
import { NowPlayingComments } from "@/components/music-player/NowPlayingComments";
import { KeyboardMiniBar } from "@/components/music-player/KeyboardMiniBar";
import { QueueEmpty } from "@/components/music-player/QueueEmpty";
import { useKeyboardOpen } from "@/components/music-player/use-keyboard-open";
import { useCommentThread } from "@/components/track-audio/AudioCommentSection";
import {
  MuteButton,
  SecondaryControls,
  Transport,
  VolumeSlider,
} from "@/components/music-player/PlayerControls";
import { LavaField } from "@/components/music-player/LavaField";
import { LiveLoudnessScale } from "@/components/loudness/LiveLoudnessScale";
import { LiveSpectrumScale } from "@/components/spectrum/LiveSpectrumScale";
import type { SpectrumCurve } from "@/components/spectrum/SpectrumScale";
import { useTrackAudioMeasure } from "@/components/track-audio/measures";
import { useFormat } from "@workspace/ui/components/format-provider";
import { spectrumWindow, type Spectrum } from "@workspace/dsp/spectrum";
import { Scrub } from "@/components/music-player/Scrub";
import { ENTITIES } from "@/entities";
import {
  artistLabel,
  trackLabel,
  type MusicPlayerTrack,
} from "@/components/music-player/types";
import { AppLink } from "@/components/navigation/AppLink";
import { CompareSwitch } from "@/components/track-audio/CompareSwitch";
import { VersionBadge } from "@/components/track-audio/VersionBadge";
import { useVisualsPolicy } from "@/lib/policies/provider";
import { hrefFromParsedRoute, IMAGE_WIDTHS, imageUrl } from "@/lib/utils";
import {
  ArrowUpRight,
  ChevronDown,
  Message,
  Playlist,
  Sliders,
  Versions as VersionsIcon,
} from "@backshelf/icons";
import { Button } from "@workspace/ui/components/button";
import { useHaptics } from "@workspace/ui/components/haptics";
import { IconButton } from "@workspace/ui/components/icon-button";
import { Logo } from "@workspace/ui/components/logo";
import { useDitherBandSampler } from "@/components/music-player/use-band-envelope";
import { MastheadDither } from "@workspace/ui/components/masthead-dither";
import {
  Sheet,
  SheetContent,
  SheetTitle,
} from "@workspace/ui/components/sheet";
import { Spinner } from "@workspace/ui/components/spinner";
import { AnimatePresence, LEAVE, m, OPTICAL } from "@workspace/ui/lib/motion";
import { LABEL } from "@workspace/ui/lib/shell";
import { cn } from "@workspace/ui/lib/utils";
import type { TrackAudioWithAsset } from "@workspace/api/api";
import dynamic from "next/dynamic";
import { TrackAudioDropdown } from "@/components/track-audio/TrackAudioDropdown";
import { useVersionSwitch } from "@/components/track-audio/use-version-switch";
import { useMemo, useRef } from "react";

// The sortable list pulls in dnd-kit, which the view would otherwise carry for
// a pane most sessions never flip to.
const QueueList = dynamic(() => import("./QueueList"), {
  ssr: false,
  loading: () => (
    <div className={"flex justify-center py-4"}>
      <Spinner />
    </div>
  ),
});

// The Lab pulls in seven DSP rack modules, which the player would otherwise
// carry for a pane most sessions never flip to.
const LabView = dynamic(
  () => import("@/components/lab/LabView").then((m) => m.LabView),
  {
    ssr: false,
    loading: () => (
      <div className={"flex justify-center py-4"}>
        <Spinner />
      </div>
    ),
  }
);

const SHEET =
  "inset-0 isolate h-dvh max-h-none overflow-hidden rounded-none border-0 pt-[env(safe-area-inset-top)] pb-0 [[data-keyboard]_&]:h-[calc(100dvh-var(--keyboard,0px))] [[data-keyboard]_&]:max-h-[calc(100dvh-var(--keyboard,0px))]";

const CONTENT = cn(
  "relative z-1 mx-auto flex min-h-0 w-full flex-1 flex-col gap-3 pb-4",
  "pr-[max(var(--gutter),env(safe-area-inset-right))] pl-[max(var(--gutter),env(safe-area-inset-left))]",
  "md:max-w-xl md:pr-[max(1.25rem,env(safe-area-inset-right))] md:pl-[max(1.25rem,env(safe-area-inset-left))] lg:max-w-4xl",
  "short:max-w-4xl"
);

/** Studio hairline pill shared across the sheet header action and mode bar. */
const STUDIO_PILL = cn(
  "inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-xs border border-rule-strong",
  "bg-[color-mix(in_oklab,var(--paper)_68%,transparent)] px-2.5 font-mono text-micro text-ink-soft motion-ink",
  "hover:border-ink-faint hover:text-ink",
  "focus-visible:focus-ring",
  "aria-pressed:border-[color-mix(in_oklab,var(--art)_55%,transparent)] aria-pressed:bg-[color-mix(in_oklab,var(--paper)_78%,var(--art)_20%)] aria-pressed:text-ink",
  "coarse:min-h-11 [&_svg]:size-3.5"
);

/** The page the playing item came from, when it has one to go back to. */
const ownerHref = (track: MusicPlayerTrack | null) => {
  const route = track && ownerRoute(track);
  return route && track?.projectId != null
    ? hrefFromParsedRoute(route, track.projectId)
    : null;
};

const COVER_WIDTHS = IMAGE_WIDTHS.filter((width) => width >= 256);

/** The artwork at full studio sleeve scale, or the recessed mark panel when bare. */
/**
 * The cover as the largest square its grid row leaves room for, so a short
 * screen shrinks the artwork instead of running it under its neighbours. From
 * `lg` it is as wide as its column.
 */
function Cover({ cover }: { cover: string | undefined }) {
  const url = imageUrl(cover, 1024);
  const smallUrl = imageUrl(cover, 256);
  const srcSet =
    url && smallUrl && smallUrl !== url
      ? COVER_WIDTHS.map((width) => `${imageUrl(cover, width)} ${width}w`).join(
          ", "
        )
      : undefined;
  const isPhone = useIsMobile();
  const { coverInSheet } = useNowPlaying();

  return (
    <div
      data-slot={"now-playing-cover"}
      className={
        "@container-size grid size-full place-items-center lg:[container-type:normal] short:[container-type:size]"
      }
    >
      <div
        className={
          "aspect-square w-[min(100cqw,100cqh)] lg:w-full short:w-[min(100cqw,100cqh)]"
        }
      >
        {url ? (
          <CoverMorph active={isPhone && coverInSheet}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={url}
              srcSet={srcSet}
              sizes={srcSet ? "(max-width: 767px) 40dvh, 400px" : undefined}
              decoding={"async"}
              alt={""}
              className={cn(
                "size-full rounded-md object-cover shadow-float ring-1 ring-[color-mix(in_oklab,var(--ink)_15%,transparent)]",
                isPhone && !coverInSheet && "invisible"
              )}
            />
          </CoverMorph>
        ) : (
          <div
            className={
              "grid size-full place-items-center rounded-md border border-rule bg-paper-sunk/80"
            }
          >
            <span className={"text-title opacity-25"} aria-hidden>
              <Logo />
            </span>
          </div>
        )}
      </div>
    </div>
  );
}

/** The playing version by name, or both and which is heard while comparing. */
function PlayingVersion({ version }: { version: number }) {
  const compare = useCompare();
  const loaded = useCurrentTrack();
  return compare?.phase === "ready" ? (
    <CompareSwitch comparing={compare} version={loaded?.trackAudio?.version} />
  ) : (
    <VersionBadge version={version} active />
  );
}

/** The playing track's identity: editorial title, version chip, and collection/artist byline. */
function Identity({
  current,
  href,
  onNavigate,
  bare,
}: {
  current: MusicPlayerTrack;
  href: string | null;
  onNavigate: () => void;
  bare: boolean;
}) {
  const title = trackLabel(current);
  const byline = [current.album, artistLabel(current)]
    .filter(Boolean)
    .join(" · ");

  return (
    <div className={"min-w-0 shrink-0"}>
      <p
        className={
          "line-clamp-2 text-subtitle leading-[1.1] font-medium tracking-[-0.015em] wrap-break-word text-ink phone:text-section"
        }
      >
        {href ? (
          <AppLink
            href={href}
            onClick={onNavigate}
            className={"hover:underline"}
          >
            {title}
          </AppLink>
        ) : (
          title
        )}
      </p>
      {(current.trackAudio || byline) && (
        <div className={"mt-2 flex flex-wrap items-center gap-x-2 gap-y-1"}>
          {current.trackAudio && (
            <PlayingVersion version={current.trackAudio.version} />
          )}
          {byline && (
            <span
              className={cn(
                "min-w-0 truncate text-small",
                bare
                  ? "text-ink-soft"
                  : "[color:color-mix(in_oklab,var(--ink)_76%,var(--art))]"
              )}
            >
              {byline}
            </span>
          )}
        </div>
      )}
    </div>
  );
}

function PlayingLoudness({
  current,
  bare,
}: {
  current: MusicPlayerTrack;
  bare: boolean;
}) {
  const lufs = current.trackAudio?.lufs ?? null;
  const version = current.trackAudio ? `v${current.trackAudio.version}` : null;
  const format = useFormat();

  useAnalysis();

  return (
    <LiveLoudnessScale
      owner={"any"}
      tone={bare ? "paper" : "art"}
      caption={"Loudness"}
      className={"shrink-0"}
      marks={
        lufs == null ? [] : [{ lufs, label: version ?? trackLabel(current) }]
      }
      pointer={lufs ?? undefined}
      label={
        lufs == null
          ? "Loudness meter"
          : `Integrated loudness ${format.lufs(lufs)} LUFS`
      }
    />
  );
}

function PlayingSpectrum({
  current,
  bare,
}: {
  current: MusicPlayerTrack;
  bare: boolean;
}) {
  const stored = useTrackAudioMeasure<Spectrum>(
    current.trackAudio?.id ?? null,
    "spectrum"
  );
  const curves: SpectrumCurve[] = stored
    ? [
        {
          ...stored,
          label: current.trackAudio
            ? `v${current.trackAudio.version}`
            : trackLabel(current),
          emphasis: "selected",
        },
      ]
    : [];

  return (
    <LiveSpectrumScale
      owner={"any"}
      tone={bare ? "paper" : "art"}
      caption={"Spectrum"}
      className={"shrink-0 max-lg:[@media(height<62.5rem)]:hidden"}
      curves={curves}
      window={spectrumWindow(curves.map((curve) => curve.db))}
      label={
        stored
          ? "Spectrum, long-term average with the live level"
          : "Live spectrum"
      }
    />
  );
}

function PlayerPane({
  current,
  href,
  onNavigate,
  bare,
}: {
  current: MusicPlayerTrack | null;
  href: string | null;
  onNavigate: () => void;
  bare: boolean;
}) {
  return (
    <div
      data-slot={"now-playing-pane"}
      className={cn(
        // The negative margin gives the cover's shadow room inside the scroller.
        "-mx-3 grid min-h-0 flex-1 grid-cols-1 content-center-safe gap-4 overflow-y-auto overscroll-contain px-3",
        "grid-rows-[minmax(7rem,min(25rem,100vw))_auto]",
        "lg:grid-cols-[minmax(0,24rem)_minmax(0,1fr)] lg:grid-rows-[auto] lg:items-center lg:gap-10",
        "short:grid-cols-1 short:grid-rows-[minmax(7rem,25rem)_auto] short:gap-3"
      )}
    >
      <Cover cover={current?.cover} />
      {current ? (
        <div className={"flex min-w-0 flex-col gap-4"}>
          <Identity
            current={current}
            href={href}
            onNavigate={onNavigate}
            bare={bare}
          />
          <div
            className={
              "flex flex-col gap-4 border-t border-rule pt-4 short:hidden phone:[@media(height<50rem)]:hidden"
            }
          >
            <PlayingLoudness current={current} bare={bare} />
            <PlayingSpectrum current={current} bare={bare} />
          </div>
        </div>
      ) : (
        <p className={"shrink-0 text-lead text-ink-soft"}>Nothing playing</p>
      )}
    </div>
  );
}

function QueueView({ current }: { current: MusicPlayerTrack | null }) {
  const upcoming = useUpcoming();
  const { clearUpcoming } = usePlayerActions();

  return (
    <div
      className={"flex min-h-0 flex-1 flex-col gap-2"}
      data-base-ui-swipe-ignore
    >
      <div className={"flex shrink-0 items-center justify-between"}>
        <span className={cn(LABEL, "text-ink-soft")}>
          Up next{" "}
          <span className={"font-mono tabular-nums"}>({upcoming.length})</span>
        </span>
        <Button
          variant={"ghost"}
          size={"sm"}
          onClick={clearUpcoming}
          disabled={upcoming.length === 0}
        >
          Clear
        </Button>
      </div>

      <div
        className={
          "flex min-h-0 flex-1 flex-col overflow-hidden rounded-sm border border-rule bg-[color-mix(in_oklab,var(--paper)_42%,transparent)] backdrop-blur-xs"
        }
      >
        {current && <CurrentTrackRow track={current} />}

        <div className={"min-h-0 flex-1 overflow-y-auto overscroll-contain"}>
          {upcoming.length > 0 ? (
            <div className={"py-1"}>
              <QueueList size={"full"} />
            </div>
          ) : (
            <QueueEmpty className={"px-3 py-8"} />
          )}
        </div>
      </div>
    </div>
  );
}

/**
 * Authoritative studio shelf below the transport: live volume fader with
 * percentage readout on the left, labelled mode pills (`Comments`, `Lab`,
 * `Up next`, `vN`) and playback overflow on the right.
 */
/** A pill's word, dropped on a phone on its side: there the row has to fit one line to stay on the screen. */
const PILL_WORD = "short:hidden";

function SecondaryRow({
  current,
  audios,
  available,
  commentsAvailable,
  commentCount,
  onSelectVersion,
}: {
  current: MusicPlayerTrack | null;
  audios: TrackAudioWithAsset[] | null;
  available: boolean;
  commentsAvailable: boolean;
  commentCount: number;
  onSelectVersion: (audioId: number) => void;
}) {
  const { view, setView } = useNowPlaying();
  const volumeControllable = useVolumeControllable();
  const { volume, muted } = usePlayerPrefs();
  const upcoming = useUpcoming();

  const showingQueue = view === "queue";
  const showingLab = view === "lab";
  const showingComments = view === "comments";
  const labAltering = useLabAltering();
  const volumePct = Math.round((muted ? 0 : volume) * 100);

  return (
    <div
      className={
        "flex shrink-0 flex-wrap items-center justify-between gap-x-3 gap-y-2 border-t border-rule pt-2.5"
      }
    >
      <div className={"flex items-center gap-2"}>
        <MuteButton size={"full"} />
        {volumeControllable && (
          <div className={"hidden w-36 items-center gap-2 md:flex"}>
            <VolumeSlider className={"flex-1"} />
            <span
              className={
                "w-8 shrink-0 text-right font-mono text-micro text-ink-soft tabular-nums select-none"
              }
            >
              {volumePct}%
            </span>
          </div>
        )}
      </div>

      <div className={"flex flex-wrap items-center justify-end gap-1.5"}>
        {commentsAvailable && (
          <button
            type={"button"}
            aria-label={
              commentCount > 0 ? `Comments (${commentCount})` : "Comments"
            }
            aria-pressed={showingComments}
            className={STUDIO_PILL}
            onClick={() => setView(showingComments ? "player" : "comments")}
          >
            {showingComments && (
              <i aria-hidden className={"size-1.5 rounded-full bg-art"} />
            )}
            <Message aria-hidden />
            <span className={PILL_WORD}>Comments</span>
            {commentCount > 0 && (
              <span className={"text-art tabular-nums"}>{commentCount}</span>
            )}
          </button>
        )}

        <button
          type={"button"}
          aria-label={labAltering ? "Lab, changing the sound" : "Lab"}
          aria-pressed={showingLab}
          className={STUDIO_PILL}
          onClick={() => setView(showingLab ? "player" : "lab")}
        >
          {(labAltering || showingLab) && (
            <i aria-hidden className={"size-1.5 rounded-full bg-art"} />
          )}
          <Sliders aria-hidden />
          <span className={PILL_WORD}>Lab</span>
        </button>

        <button
          type={"button"}
          aria-label={"Up next"}
          aria-pressed={showingQueue}
          className={STUDIO_PILL}
          onClick={() => setView(showingQueue ? "player" : "queue")}
        >
          {showingQueue && (
            <i aria-hidden className={"size-1.5 rounded-full bg-art"} />
          )}
          <Playlist aria-hidden />
          <span className={PILL_WORD}>Up next</span>
          {upcoming.length > 0 && (
            <span className={"text-ink-faint tabular-nums"}>
              {upcoming.length}
            </span>
          )}
        </button>

        {available && audios && current?.trackAudio && (
          <TrackAudioDropdown
            audios={audios}
            selectedAudioId={current.trackAudio.id}
            onSelect={onSelectVersion}
          >
            <button type={"button"} className={STUDIO_PILL}>
              <VersionsIcon aria-hidden />
              <span className={"tabular-nums"}>
                v{current.trackAudio.version}
              </span>
              <span className={"sr-only"}> Versions</span>
              <ChevronDown className={"size-3 text-ink-faint"} aria-hidden />
            </button>
          </TrackAudioDropdown>
        )}

        <SecondaryControls.Overflow size={"full"} />
      </div>
    </div>
  );
}

const ROUTED_NOTICE_COPY: Record<RoutedNoticeReason, string> = {
  lab: "Lab on · playback stops when the screen locks",
  analysis: "Live analysis on · playback stops when the screen locks",
};

function RoutedNotice() {
  const reason = useRoutedNotice();
  if (!reason) return null;
  return (
    <p className={"text-center font-mono text-micro text-ink-soft"}>
      {ROUTED_NOTICE_COPY[reason]}
    </p>
  );
}

function NowPlayingScope({ open }: { open: boolean }) {
  useCommandScope(NOW_PLAYING_SCOPE, undefined, open);
  // A comparison outlives the track page that started it, and `v` with it.
  const comparing = useCompare();
  const surface = useMemo(() => ({ comparing }), [comparing]);
  useCommandScope(TRACK_AUDIO_SCOPE, surface, open && comparing !== null);
  return null;
}

function NowPlayingDither({
  cover,
  trackAudioId,
  active = true,
  dimmed = false,
}: {
  cover: string | null;
  trackAudioId: number | null;
  active?: boolean;
  dimmed?: boolean;
}) {
  useAnalysis();
  const routed = useRouted();
  const analyser = useAnalyser();
  const playing = useIsPlaying();
  const sampleBands = useDitherBandSampler(trackAudioId, active && !routed);
  const coverUrl = cover ? imageUrl(cover, 256) : null;

  return (
    <MastheadDither
      fullBleed
      imageUrl={coverUrl}
      analyser={routed ? analyser : null}
      sampleBands={routed ? null : sampleBands}
      playing={playing}
      active={active}
      className={cn("z-0 motion-reveal", dimmed && "opacity-20")}
    />
  );
}

const VIEW_SUFFIX: Partial<
  Record<"player" | "queue" | "lab" | "comments", string>
> = {
  queue: "Up next",
  lab: "Lab",
  comments: "Comments",
};

export default function NowPlaying() {
  const { open, setOpen, view, fromCover } = useNowPlaying();
  // What the sheet names and measures is what is heard; the queue, the Lab
  // and the file that failed to load are the loaded track's.
  const loaded = useCurrentTrack();
  const current = useHeardTrack();
  const heardOffset = useHeardOffset();
  const origin = useQueueOrigin();
  const art = useCurrentArt();
  const loadError = useLoadError();
  const { retry } = usePlayerActions();
  const haptic = useHaptics();
  const { lavaField } = useVisualsPolicy();
  const isPhone = useIsMobile();
  const keyboardOpen = useKeyboardOpen();
  const stampActionRef = useRef<(() => void) | null>(null);

  const close = () => setOpen(false);
  const bare = !current?.cover;
  const href = ownerHref(current);
  const failed =
    loadError !== null &&
    loaded !== null &&
    loadError.assetId === loaded.asset.id;

  // Only a queue played from a collection carries on through it, so only that
  // says so: a track played on its own just knows which one it is on.
  const heading = origin?.name ? `Playing from ${origin.name}` : "Now playing";
  const viewSuffix = VIEW_SUFFIX[view];

  const commentsAvailable =
    current?.trackAudio?.id != null && current.projectId != null;
  const commentsAudioId =
    open && commentsAvailable ? current.trackAudio!.id : 0;
  const thread = useCommentThread(commentsAudioId);
  const compactKeyboard =
    isPhone &&
    view === "comments" &&
    commentsAvailable &&
    Boolean(current?.trackAudio) &&
    keyboardOpen;

  const {
    audios: versionAudios,
    select: selectVersion,
    available: versionsAvailable,
  } = useVersionSwitch(current, open && view !== "queue");

  return (
    <Sheet
      open={open}
      onOpenChange={(next, details) => {
        if (!next && details.reason === "swipe") haptic();
        setOpen(next);
      }}
    >
      <SheetContent
        side={"bottom"}
        showCloseButton={false}
        aria-describedby={undefined}
        entrance={fromCover ? "fade" : "slide"}
        overlayClassName={"supports-backdrop-filter:backdrop-blur-none"}
        className={SHEET}
        style={art}
      >
        <NowPlayingScope open={open} />
        {!bare && (
          <ArtField
            cover={current?.cover ?? null}
            scrim={"full"}
            art={art}
            field={
              lavaField ? (
                <LavaField active={open && view === "player"} />
              ) : undefined
            }
          />
        )}
        <NowPlayingDither
          cover={current?.cover ?? null}
          trackAudioId={current?.trackAudio?.id ?? null}
          active={open && view === "player"}
          dimmed={view !== "player"}
        />

        <div
          className={cn(
            CONTENT,
            !bare && "on-art",
            compactKeyboard && "gap-0 pb-0"
          )}
        >
          <header
            className={
              "flex h-13 shrink-0 items-center justify-between gap-2 border-b border-rule/70"
            }
          >
            <div className={"flex min-w-0 items-center gap-1"}>
              <IconButton
                size={"touch"}
                aria-label={"Close"}
                onClick={close}
                className={"-ml-2"}
              >
                <ChevronDown />
              </IconButton>
              <SheetTitle
                className={cn(
                  LABEL,
                  "flex min-w-0 items-center gap-1.5 truncate text-ink"
                )}
              >
                <span aria-hidden className={"text-art"}>
                  +
                </span>
                <span className={"min-w-0 truncate"}>{heading}</span>
                {viewSuffix && (
                  <span
                    aria-hidden
                    className={"shrink-0 font-mono text-ink-soft"}
                  >
                    {"// "}
                    {viewSuffix}
                  </span>
                )}
              </SheetTitle>
            </div>

            {current && href && (
              <AppLink href={href} onClick={close} className={STUDIO_PILL}>
                <span>
                  {`Open ${ENTITIES[current.ownerType].nouns.singular}`}
                </span>
                <ArrowUpRight aria-hidden />
              </AppLink>
            )}
          </header>

          <div
            className={
              "flex min-h-0 flex-1 flex-col gap-3 short:flex-row short:gap-8"
            }
          >
            <AnimatePresence mode={"wait"} initial={false}>
              <m.div
                key={view}
                variants={OPTICAL}
                initial={"hidden"}
                animate={"shown"}
                exit={{ opacity: 0, transition: LEAVE.quick }}
                className={"flex min-h-0 min-w-0 flex-1 flex-col"}
              >
                {view === "queue" ? (
                  <QueueView current={current} />
                ) : view === "lab" ? (
                  <LabView current={loaded} audios={versionAudios} />
                ) : view === "comments" &&
                  commentsAvailable &&
                  current?.trackAudio ? (
                  <NowPlayingComments
                    current={{ ...current, trackAudio: current.trackAudio }}
                    thread={thread}
                    compactKeyboard={compactKeyboard}
                    stampActionRef={stampActionRef}
                  />
                ) : (
                  <PlayerPane
                    current={current}
                    href={href}
                    onNavigate={close}
                    bare={bare}
                  />
                )}
              </m.div>
            </AnimatePresence>

            {!compactKeyboard && (
              <div
                className={
                  "flex shrink-0 flex-col gap-3 short:min-w-0 short:flex-1 short:justify-center-safe short:overflow-y-auto"
                }
              >
                {view !== "lab" && <LabStrip className={"mt-1 -mb-1"} />}
                <div className={"mt-2 shrink-0"} data-base-ui-swipe-ignore>
                  {failed ? (
                    <AudioLoadErrorNotice variant={"inline"} onRetry={retry} />
                  ) : (
                    <Scrub
                      size={"full"}
                      marks={
                        commentsAvailable
                          ? marksOnPlayerClock(thread.commentMarks, heardOffset)
                          : undefined
                      }
                    />
                  )}
                </div>

                <div
                  className={
                    "flex shrink-0 items-center justify-center gap-3 sm:gap-5"
                  }
                >
                  <Transport size={"full"} />
                </div>

                <RoutedNotice />

                <SecondaryRow
                  current={current}
                  audios={versionAudios}
                  available={versionsAvailable}
                  commentsAvailable={commentsAvailable}
                  commentCount={
                    !thread.loading && !thread.error
                      ? thread.comments.length
                      : 0
                  }
                  onSelectVersion={selectVersion}
                />
              </div>
            )}
          </div>
        </div>
        {compactKeyboard && (
          <KeyboardMiniBar
            bare={bare}
            onStamp={() => stampActionRef.current?.()}
          />
        )}
      </SheetContent>
    </Sheet>
  );
}
