"use client";

import { labHasChanges } from "@/components/lab/lab-view-model";
import {
  audibleSide,
  comparedSide,
  heardOffsetSeconds,
  heardTrack,
} from "@/components/music-player/audible-side";
import {
  PlayerSnapshot,
  PlayerStore,
} from "@/components/music-player/player-store";
import type { MusicPlayerOwnerType } from "@/components/music-player/types";
import { labSummary } from "@/lib/dsp/bounce-name";
import { heardLab, labAlters } from "@/lib/dsp/lab-settings";
import { useLabPolicy, usePlaybackPolicy } from "@/lib/policies/provider";
import { imageUrl } from "@/lib/utils";
import { artVarsFromAccent, type ArtVars } from "@workspace/ui/lib/art";
import { useCoarsePointer } from "@workspace/ui/hooks/use-coarse-pointer";
import { useLatestRef } from "@workspace/ui/hooks/use-latest-ref";
import {
  createContext,
  useCallback,
  use,
  useEffect,
  useLayoutEffect,
  useMemo,
  useSyncExternalStore,
} from "react";

export const PlayerStoreContext = createContext<PlayerStore | null>(null);

export const useMusicPlayerStore = () => {
  const store = use(PlayerStoreContext);
  if (!store)
    throw new Error("Music player hooks require a MusicPlayerProvider");
  return store;
};

/** Takes deleted rows' audio out of the queue; does nothing with no player mounted. */
export const useRemoveOwnedAudio = () => {
  const store = use(PlayerStoreContext);
  return useCallback(
    (ownerType: MusicPlayerOwnerType, ownerIds: readonly number[]) =>
      store?.actions.removeOwned(ownerType, ownerIds),
    [store]
  );
};

const usePlayer = <T>(select: (snapshot: PlayerSnapshot) => T): T => {
  const store = useMusicPlayerStore();
  return useSyncExternalStore(
    store.subscribe,
    () => select(store.getSnapshot()),
    () => select(store.getServerSnapshot())
  );
};

const selectCurrent = (s: PlayerSnapshot) => s.current;
const selectCurrentAssetId = (s: PlayerSnapshot) => s.current?.asset.id ?? null;
const selectUpcoming = (s: PlayerSnapshot) => s.upcoming;
const selectOrigin = (s: PlayerSnapshot) => s.origin;
const selectIsPlaying = (s: PlayerSnapshot) => s.isPlaying;
const selectDuration = (s: PlayerSnapshot) => s.duration;
const selectLoadError = (s: PlayerSnapshot) => s.loadError;
const selectPrefs = (s: PlayerSnapshot) => s.prefs;
const selectVolumeControllable = (s: PlayerSnapshot) => s.volumeControllable;
const selectCompare = (s: PlayerSnapshot) => s.compare;
const selectAnalyser = (s: PlayerSnapshot) => s.analyser;
const selectRouted = (s: PlayerSnapshot) => s.routed;
const selectLabEq = (s: PlayerSnapshot) => s.lab.settings.rack.eq;
const selectLabComp = (s: PlayerSnapshot) => s.lab.settings.rack.comp;
const selectLabReverb = (s: PlayerSnapshot) => s.lab.settings.rack.reverb;
const selectLabAuditions = (s: PlayerSnapshot) => s.lab.settings.auditions;
const selectLabMode = (s: PlayerSnapshot) => s.lab.settings.mode;
const selectLabSpeed = (s: PlayerSnapshot) => s.lab.settings.speed;
const selectLabPitch = (s: PlayerSnapshot) => s.lab.settings.pitch;
const selectLabPhase = (s: PlayerSnapshot) => s.lab.phase;
const selectLabFraction = (s: PlayerSnapshot) => s.lab.fraction;
const selectLabReason = (s: PlayerSnapshot) => s.lab.reason;
const selectLabRetryable = (s: PlayerSnapshot) => s.lab.retryable;
const selectLabSource = (s: PlayerSnapshot) => s.lab.source;
const selectLabBypass = (s: PlayerSnapshot) => s.lab.bypass;
const selectLabAltering = (s: PlayerSnapshot) =>
  !s.lab.bypass && labAlters(s.lab.settings);
const selectHeardLab = (s: PlayerSnapshot) => heardLab(s.lab);
const selectLabTarget = (s: PlayerSnapshot) => s.lab.targetLufs;
const selectBounce = (s: PlayerSnapshot) => s.bounce;
const selectCompareProgress = (s: PlayerSnapshot) => s.compareProgress;
const selectAudibleSide = (s: PlayerSnapshot) =>
  audibleSide(s.compare, s.lab.phase === "live");
const selectComparedSide = (s: PlayerSnapshot) => comparedSide(s.compare);
const selectHeardSide = (s: PlayerSnapshot) =>
  s.compare?.phase === "ready" ? s.compare.active : null;
const selectHeardOffset = (s: PlayerSnapshot) => heardOffsetSeconds(s.compare);

export const useCurrentTrack = () => usePlayer(selectCurrent);
export const useCurrentAssetId = () => usePlayer(selectCurrentAssetId);
/**
 * The loaded track as it sounds: at the compared version while a comparison
 * is on B. For whatever names the version, or reads its loudness, comments or
 * measures; the queue and the loaded file are {@link useCurrentTrack}'s.
 */
export const useHeardTrack = () => {
  const current = usePlayer(selectCurrent);
  const compare = usePlayer(selectCompare);
  return useMemo(() => heardTrack(current, compare), [current, compare]);
};
/** Which side of a ready comparison is heard, or null without one. */
export const useHeardSide = () => usePlayer(selectHeardSide);
/** Seconds to add to the player's clock for the time in the version heard. */
export const useHeardOffset = () => usePlayer(selectHeardOffset);
export const useUpcoming = () => usePlayer(selectUpcoming);
/** The collection the queue was played from, or null for any other queue. */
export const useQueueOrigin = () => usePlayer(selectOrigin);
export const useIsPlaying = () => usePlayer(selectIsPlaying);
export const useDuration = () => usePlayer(selectDuration);
/** The current asset's audio load failure, or null; `usePlayerActions().retry` reloads it. */
export const useLoadError = () => usePlayer(selectLoadError);
export const usePlayerPrefs = () => usePlayer(selectPrefs);
export const usePlayerActions = () => useMusicPlayerStore().actions;
/** The A/B comparison in progress, or null. */
export const useCompare = () => usePlayer(selectCompare);
/**
 * A preparing comparison's progress, 0..1. Selected on its own, so a
 * download's progress re-renders only the one line that shows it.
 */
export const useCompareProgress = () => usePlayer(selectCompareProgress);
/** Which live meter side is heard: a compared source, the Lab's output, or the element. */
export const useAudibleSide = () => usePlayer(selectAudibleSide);
/** The compared source that is not heard, while a comparison is ready; else null. */
export const useComparedSide = () => usePlayer(selectComparedSide);
/** The Lab's parametric EQ slice alone, steady across unrelated Lab changes. */
export const useLabEq = () => usePlayer(selectLabEq);
/** The Lab's compressor slice alone, steady across unrelated Lab changes. */
export const useLabComp = () => usePlayer(selectLabComp);
/** The Lab's reverb slice alone, steady across unrelated Lab changes. */
export const useLabReverb = () => usePlayer(selectLabReverb);
/** The Lab's auditions slice alone, steady across unrelated Lab changes. */
export const useLabAuditions = () => usePlayer(selectLabAuditions);
/** The Lab's playback speed alone, steady across rack and audition changes. */
export const useLabSpeed = () => usePlayer(selectLabSpeed);
/** The Lab's time-and-pitch settings and preparing status, isolated from rack and audition changes. */
export const useLabSpeedPitch = () => ({
  mode: usePlayer(selectLabMode),
  speed: usePlayer(selectLabSpeed),
  pitch: usePlayer(selectLabPitch),
  phase: usePlayer(selectLabPhase),
  fraction: usePlayer(selectLabFraction),
  reason: usePlayer(selectLabReason),
  retryable: usePlayer(selectLabRetryable),
  source: usePlayer(selectLabSource),
});
/** Whether the Lab is currently bypassed. */
export const useLabBypass = () => usePlayer(selectLabBypass);
/** Whether any Lab setting differs from the policy's starting defaults. */
export const useLabDirty = () => {
  const policy = useLabPolicy();
  return usePlayer(
    useCallback(
      (s: PlayerSnapshot) => labHasChanges(s.lab.settings, policy),
      [policy]
    )
  );
};
/** Whether the Lab is actively altering playback (not bypassed and at least one setting away from plain). */
export const useLabAltering = () => usePlayer(selectLabAltering);
/**
 * The Lab settings as they are heard, for a control outside the Lab: it shows
 * the plain ones while the Lab is off, and turns it on when it is used.
 */
export const useHeardLab = () => usePlayer(selectHeardLab);
/** Whether the Lab is on, and with what: "Lab on: 1.15×, EQ". */
export const useLabSummary = () => {
  const policy = useLabPolicy();
  return usePlayer(
    useCallback(
      (s: PlayerSnapshot) =>
        labSummary(s.lab, { ...policy, normaliseTargetLufs: s.lab.targetLufs }),
      [policy]
    )
  );
};
/** The normalise target the playing track is heard at, for naming it. */
export const useLabTarget = () => usePlayer(selectLabTarget);
/**
 * A bounce's lifecycle, or null. Selected on its own — rather than through
 * `useLab` — so a checkpoint only re-renders the Bounce section, not every
 * reader of the Lab's settings and phase.
 */
export const useBounce = () => usePlayer(selectBounce);

/**
 * Whether to offer a volume control at all. iOS keeps the volume to itself, so
 * there the slider would move without changing anything; muting still works.
 */
export const useVolumeControllable = () => usePlayer(selectVolumeControllable);

/**
 * Whether the loaded item is this owner (and, for a track, this asset). A
 * collection is loaded when the queue was played from it: one of its tracks
 * playing on its own is not the collection playing. A boolean selector, so a
 * row's play control re-renders only when its own answer changes rather than
 * on every queue change.
 */
export const useIsCurrent = (
  kind: "track" | "collection",
  id: number,
  assetId?: number
) =>
  usePlayer(
    useCallback(
      (s: PlayerSnapshot) => {
        const current = s.current;
        if (!current) return false;
        if (kind === "collection") return s.origin?.collectionId === id;
        return (
          current.ownerType === "track" &&
          current.ownerId === id &&
          (assetId === undefined || current.asset.id === assetId)
        );
      },
      [kind, id, assetId]
    )
  );

/**
 * The playing track's accent as the `--art-*` channel (resolved to `--art` by
 * theme in `globals.css`) plus `--art-image`, for the player to tint itself by
 * what is loaded rather than by the page it sits on. Grayscale until a track
 * with a resolved accent is playing.
 */
export const useCurrentArt = (): ArtVars => {
  const current = useCurrentTrack();
  const hue = current?.accentHue;
  const chroma = current?.accentChroma;
  const cover = current?.cover;

  return useMemo(
    () => artVarsFromAccent(hue, chroma, cover ? imageUrl(cover, 256) : null),
    [hue, chroma, cover]
  );
};

/**
 * The engine's analyser: null until a surface calls {@link useAnalysis} and
 * the graph comes up, and null for good where Web Audio is unavailable or the
 * context would not start. Selected from the snapshot, since a reader can
 * mount well before the node exists and has to re-render when it arrives.
 */
export const useAnalyser = () => usePlayer(selectAnalyser);

/**
 * Whether playback currently runs through Web Audio rather than the
 * elements' own output — what `useSideFrames` gates on, and what `LavaField`
 * draws its resting frame without.
 */
export const useRouted = () => usePlayer(selectRouted);

/**
 * Declares that this surface reads the audio itself — the scope, the live
 * meters — and asks the player to route playback through Web Audio so that
 * there is something to read.
 *
 * This is the one thing that stops a phone playing with the screen off: iOS
 * suspends an AudioContext when the device locks, and an element routed
 * through one falls silent with it. The engine's `requestAnalysis` is where
 * that rule lives — a no-op on a coarse pointer, whatever asked — so this
 * hook always asks and never has to know the pointer type itself. The room's
 * breath never asks: it shows a live level when something else has turned
 * the graph on, and rests when nothing has.
 *
 * `wanted` lets a surface ask only while it has something to show; once the
 * graph is up it stays up, so turning it false again changes nothing.
 */
export const useAnalysis = (wanted = true) => {
  const { requestAnalysis } = usePlayerActions();
  useEffect(() => {
    if (wanted) requestAnalysis();
  }, [wanted, requestAnalysis]);
};

/**
 * Whether playing audio has live levels to show. On a touchscreen it does only
 * while the playback policy allows live analysis, or something else (the Lab)
 * already routes playback; a meter shows what was measured instead.
 */
export const useMetered = () => {
  const coarse = useCoarsePointer();
  const routed = useRouted();
  const { analysisOnTouch } = usePlaybackPolicy();
  return !coarse || routed || analysisOnTouch;
};

const selectLabLive = (s: PlayerSnapshot) => s.lab.phase === "live";

/** Why Web Audio routing is active on a coarse-pointer device. */
export type RoutedNoticeReason = "lab" | "analysis";

/**
 * Why the sheet's screen-lock notice belongs on screen, or null when nothing
 * needs announcing: `"lab"` while the Lab is live, `"analysis"` when playback
 * is routed for live meters/visuals (`analysisOnTouch`) with the Lab off.
 */
export function showsRoutedNotice(
  routed: boolean,
  coarse: boolean,
  labLive: boolean
): RoutedNoticeReason | null {
  if (!routed || !coarse) return null;
  return labLive ? "lab" : "analysis";
}

/** {@link showsRoutedNotice} against the live snapshot and pointer type. */
export const useRoutedNotice = (): RoutedNoticeReason | null => {
  const routed = useRouted();
  const coarse = useCoarsePointer();
  const labLive = usePlayer(selectLabLive);
  return showsRoutedNotice(routed, coarse, labLive);
};

/**
 * Calls `draw` with the playhead position on every progress emission (one per
 * animation frame while playing) and after every commit of the calling
 * component, so a changed duration, drag or bar count repaints at once even
 * while paused.
 *
 * The position never enters React state: `useSyncExternalStore` updates are
 * blocking, and one per frame restarts every navigation transition before it
 * can commit. `draw` writes the DOM directly, as `useLoudnessFrames` does.
 * Anything that needs the position at event time reads
 * `useMusicPlayerStore().getProgress()` instead.
 */
export function useProgressFrames(
  draw: (seconds: number) => void,
  active = true
) {
  const store = useMusicPlayerStore();
  const drawRef = useLatestRef(draw);

  // Layout, not passive, so a remount or reveal paints the position before the
  // browser shows the empty or stale readout. It calls this render's `draw`
  // directly: the ref only catches up in a passive effect, after this one.
  useLayoutEffect(() => {
    if (active) draw(store.getProgress());
  });

  useEffect(() => {
    if (!active) return;
    return store.subscribeProgress((seconds) => drawRef.current(seconds));
  }, [store, drawRef, active]);
}

/** Sets a text node only when it changed; a draw runs every frame but the
 *  clock moves once a second. */
export function writeText(node: Node | null, text: string) {
  if (node && node.textContent !== text) node.textContent = text;
}

/** Sets an attribute only when it changed, for the same reason as
 *  {@link writeText}. */
export function writeAttribute(
  element: Element | null,
  name: string,
  value: string
) {
  if (element && element.getAttribute(name) !== value)
    element.setAttribute(name, value);
}
