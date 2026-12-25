"use client";

import { useJobsFinish } from "@/components/jobs/JobsProvider";
import { ANALYSIS_KINDS } from "@/components/track-audio/analysis-kinds";
import {
  clientGetTrackAudioDiff,
  clientGetTrackAudioMeasure,
} from "@/lib/client-api";
import {
  isActionError,
  type ActionError,
} from "@workspace/api/lib/action-result";
import type { MeasureName } from "@workspace/api/lib/enums";
import type { TrackAudioDiff } from "@workspace/api/api";
import { useCallback, useEffect, useState, useSyncExternalStore } from "react";

/** How long to wait before each retry of a version the server has no
 *  measurement for yet. Its 404 queues the analysis, so the value fills in on
 *  a later try without anything having to remount. */
export const MEASUREMENT_RETRY_DELAYS_MS = [3000, 6000, 12000, 24000];

/** The identity a list of versions is cached and memoised under. */
export const measurementKey = (trackAudioIds: readonly number[]) =>
  trackAudioIds.join(",");

const idsOf = (key: string) => (key === "" ? [] : key.split(",").map(Number));

const wait = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms));

type MeasurementState<T> =
  | { status: "idle"; data: null; error: null }
  | { status: "loading"; data: null; error: null }
  | { status: "ready"; data: T; error: null }
  | { status: "unavailable"; data: null; error: null }
  | { status: "error"; data: null; error: string };

export type MeasurementStatusResult<T> = MeasurementState<T> & {
  retry: () => void;
};

const IDLE_STATE: MeasurementState<never> = {
  status: "idle",
  data: null,
  error: null,
};

const LOADING_STATE: MeasurementState<never> = {
  status: "loading",
  data: null,
  error: null,
};

export type MeasurementStore<T> = {
  /** Fetches once for the page's life; a failure evicts so the next call tries again. */
  load: (trackAudioId: number) => Promise<T>;
  /** Asks for every id under `key` that has not landed, ignoring failures. An
   *  id already being fetched reads once more before its ladder gives up. */
  loadMissing: (key: string) => void;
  /** Clears any recorded failure for `trackAudioId` and restarts its fetch. */
  retry: (trackAudioId: number) => void;
  subscribe: (listener: () => void) => () => void;
  /** The values that have landed under `key`, the same map until one more does. */
  snapshot: (key: string) => ReadonlyMap<number, T>;
  /** Typed status snapshot for a single id, referentially stable until state changes. */
  stateSnapshot: (trackAudioId: number | null) => MeasurementState<T>;
};

type LazyMeasurement<T> = {
  load: MeasurementStore<T>["load"];
  /** The stored value, null until it arrives or when `trackAudioId` is null. */
  use: (trackAudioId: number | null) => T | null;
  /** Typed status + retry handle for one version. */
  useStatus: (trackAudioId: number | null) => MeasurementStatusResult<T>;
  /** Every value that has landed among `trackAudioIds`, on one subscription. */
  useMany: (trackAudioIds: number[]) => ReadonlyMap<number, T>;
};

/**
 * The cache behind a lazy measurement: one entry per version for the page's
 * life, a retry ladder over the 404 the server answers with while the
 * analysis has not run, and one request per version however many readers ask.
 *
 * Snapshots are memoised per id list so a reader that re-renders for another
 * reason is handed the same map back.
 */
/** Maximum cached measure entries retained per store before LRU eviction. */
const DEFAULT_MEASURE_CACHE_CAP = 200;

export function createMeasurementStore<T>(
  fetchOne: (trackAudioId: number) => Promise<T | null | ActionError>,
  missing: string,
  { maxEntries = DEFAULT_MEASURE_CACHE_CAP }: { maxEntries?: number } = {}
): MeasurementStore<T> {
  const loaded = new Map<number, T>();
  const failed = new Map<number, string>();
  const inFlight = new Map<number, Promise<T>>();
  /** In-flight ids asked for again since their latest read went out: that
   *  read may predate the value, so a 404 from it is not the last word. */
  const askedAgain = new Set<number>();
  const listeners = new Set<() => void>();
  const snapshots = new Map<
    string,
    { version: number; map: ReadonlyMap<number, T> }
  >();
  const stateSnapshots = new Map<
    number,
    { version: number; state: MeasurementState<T> }
  >();
  /** Bumped on every arrival, failure, or eviction, so memoised snapshots know they are stale. */
  let version = 0;

  function notify() {
    for (const listener of listeners) listener();
  }

  function touchLoaded(trackAudioId: number, value: T) {
    loaded.delete(trackAudioId);
    loaded.set(trackAudioId, value);
    while (loaded.size > maxEntries) {
      const oldest = loaded.keys().next().value;
      if (oldest === undefined) break;
      loaded.delete(oldest);
    }
  }

  function touchFailed(trackAudioId: number, message: string) {
    failed.delete(trackAudioId);
    failed.set(trackAudioId, message);
    while (failed.size > maxEntries) {
      const oldest = failed.keys().next().value;
      if (oldest === undefined) break;
      failed.delete(oldest);
    }
  }

  function touchSnapshot(
    key: string,
    entry: { version: number; map: ReadonlyMap<number, T> }
  ) {
    snapshots.delete(key);
    snapshots.set(key, entry);
    while (snapshots.size > maxEntries) {
      const oldest = snapshots.keys().next().value;
      if (oldest === undefined) break;
      snapshots.delete(oldest);
    }
  }

  function touchStateSnapshot(
    trackAudioId: number,
    entry: { version: number; state: MeasurementState<T> }
  ) {
    stateSnapshots.delete(trackAudioId);
    stateSnapshots.set(trackAudioId, entry);
    while (stateSnapshots.size > maxEntries) {
      const oldest = stateSnapshots.keys().next().value;
      if (oldest === undefined) break;
      stateSnapshots.delete(oldest);
    }
  }

  async function fetchWithRetries(trackAudioId: number): Promise<T> {
    const delays = [...MEASUREMENT_RETRY_DELAYS_MS];
    for (;;) {
      askedAgain.delete(trackAudioId);
      const result = await fetchOne(trackAudioId);
      if (result !== null) {
        if (isActionError(result)) throw new Error(result.error);
        return result;
      }
      if (askedAgain.has(trackAudioId)) continue;
      const delay = delays.shift();
      if (delay === undefined) throw new Error(missing);
      await wait(delay);
    }
  }

  function load(trackAudioId: number): Promise<T> {
    const done = loaded.get(trackAudioId);
    if (done !== undefined) {
      touchLoaded(trackAudioId, done);
      return Promise.resolve(done);
    }

    const pending = inFlight.get(trackAudioId);
    if (pending) return pending;

    failed.delete(trackAudioId);
    const promise = fetchWithRetries(trackAudioId)
      .then(
        (value) => {
          failed.delete(trackAudioId);
          touchLoaded(trackAudioId, value);
          version++;
          notify();
          return value;
        },
        (error) => {
          const message =
            error instanceof Error && error.message ? error.message : missing;
          touchFailed(trackAudioId, message);
          version++;
          notify();
          throw error;
        }
      )
      .finally(() => {
        inFlight.delete(trackAudioId);
        askedAgain.delete(trackAudioId);
      });
    inFlight.set(trackAudioId, promise);
    return promise;
  }

  function retry(trackAudioId: number) {
    if (loaded.has(trackAudioId)) return;
    if (failed.delete(trackAudioId)) {
      version++;
      notify();
    }
    if (inFlight.has(trackAudioId)) askedAgain.add(trackAudioId);
    else void load(trackAudioId).catch(() => {});
  }

  return {
    load,

    loadMissing: (key) => {
      let clearedFailure = false;
      for (const id of idsOf(key)) {
        const existing = loaded.get(id);
        if (existing !== undefined) {
          touchLoaded(id, existing);
          continue;
        }
        if (failed.delete(id)) clearedFailure = true;
        if (inFlight.has(id)) askedAgain.add(id);
        else void load(id).catch(() => {});
      }
      if (clearedFailure) {
        version++;
        notify();
      }
    },

    retry,

    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },

    snapshot: (key) => {
      const memo = snapshots.get(key);
      if (memo && memo.version === version) {
        touchSnapshot(key, memo);
        return memo.map;
      }

      const map = new Map<number, T>();
      for (const id of idsOf(key)) {
        const value = loaded.get(id);
        if (value !== undefined) {
          touchLoaded(id, value);
          map.set(id, value);
        }
      }
      touchSnapshot(key, { version, map });
      return map;
    },

    stateSnapshot: (trackAudioId) => {
      if (trackAudioId === null) return IDLE_STATE;

      const value = loaded.get(trackAudioId);
      if (value !== undefined) {
        const memo = stateSnapshots.get(trackAudioId);
        if (memo && memo.version === version && memo.state.status === "ready") {
          touchStateSnapshot(trackAudioId, memo);
          return memo.state;
        }
        const state: MeasurementState<T> = {
          status: "ready",
          data: value,
          error: null,
        };
        touchStateSnapshot(trackAudioId, { version, state });
        return state;
      }

      const error = failed.get(trackAudioId);
      if (error !== undefined) {
        const memo = stateSnapshots.get(trackAudioId);
        if (memo && memo.version === version && memo.state.status === "error") {
          touchStateSnapshot(trackAudioId, memo);
          return memo.state;
        }
        const state: MeasurementState<T> = {
          status: "error",
          data: null,
          error,
        };
        touchStateSnapshot(trackAudioId, { version, state });
        return state;
      }

      return LOADING_STATE;
    },
  };
}

/** What a server render sees: nothing has been fetched there. */
const NONE: ReadonlyMap<number, never> = new Map<number, never>();

/**
 * A per-version measurement the server serves lazily and answers 404 for
 * until its analysis has run: peaks, a spectrum, or any other entry in the
 * server's measure registry. One cache per measurement serves every reader on
 * the page, so a remount draws at once and two blocks watching the same
 * version share one request.
 *
 * Besides the retry ladder, a missing value is asked for again whenever one
 * of the project's analysis jobs finishes, so a version whose analysis outlasts
 * the ladder fills in without a remount, even while other analysis is still
 * running.
 */
function createTrackAudioMeasurement<T>(
  fetchOne: (trackAudioId: number) => Promise<T | null | ActionError>,
  missing: string
): LazyMeasurement<T> {
  const store = createMeasurementStore(fetchOne, missing);

  function useMany(trackAudioIds: number[]): ReadonlyMap<number, T> {
    const key = measurementKey(trackAudioIds);

    const values = useSyncExternalStore(
      store.subscribe,
      useCallback(() => store.snapshot(key), [key]),
      () => NONE as ReadonlyMap<number, T>
    );

    useEffect(() => store.loadMissing(key), [key]);
    useJobsFinish(
      ANALYSIS_KINDS,
      useCallback(() => store.loadMissing(key), [key])
    );

    return values;
  }

  function useStatus(trackAudioId: number | null): MeasurementStatusResult<T> {
    const key = trackAudioId === null ? "" : String(trackAudioId);

    const state = useSyncExternalStore(
      store.subscribe,
      useCallback(() => store.stateSnapshot(trackAudioId), [trackAudioId]),
      () => (trackAudioId === null ? IDLE_STATE : LOADING_STATE)
    );

    useEffect(() => store.loadMissing(key), [key]);
    useJobsFinish(
      ANALYSIS_KINDS,
      useCallback(() => store.loadMissing(key), [key])
    );

    const retry = useCallback(() => {
      if (trackAudioId !== null) store.retry(trackAudioId);
    }, [trackAudioId]);

    return { ...state, retry };
  }

  function useOne(trackAudioId: number | null): T | null {
    const values = useMany(trackAudioId === null ? [] : [trackAudioId]);
    return trackAudioId === null ? null : (values.get(trackAudioId) ?? null);
  }

  return { load: store.load, use: useOne, useStatus, useMany };
}

const MISSING_MEASURE_MESSAGES: Partial<Record<MeasureName, string>> = {
  loudnessCurve: "Loudness analysis is not available yet",
};

/**
 * One lazy measurement per measure name, built the first time it is asked
 * for, so a page that never reads `spectrum` never allocates its cache. Every
 * caller of one measure shares the same store, the same way the old
 * per-measure hooks did.
 */
const measurementsByName = new Map<MeasureName, LazyMeasurement<unknown>>();

function measurementFor<T>(measure: MeasureName): LazyMeasurement<T> {
  let instance = measurementsByName.get(measure);
  if (!instance) {
    instance = createTrackAudioMeasurement(
      (trackAudioId) =>
        clientGetTrackAudioMeasure<unknown>(trackAudioId, measure),
      MISSING_MEASURE_MESSAGES[measure] ?? `${measure} is not available yet`
    );
    measurementsByName.set(measure, instance);
  }
  return instance as LazyMeasurement<T>;
}

/**
 * Fetches one version's value for a measure once for the page's life; a
 * failure evicts the entry, so the next caller tries again instead of
 * replaying the failure.
 */
export function loadTrackAudioMeasure<T>(
  trackAudioId: number,
  measure: MeasureName
): Promise<T> {
  return measurementFor<T>(measure).load(trackAudioId);
}

/**
 * A version's stored value for one of the server's measures, null until it
 * arrives or when `trackAudioId` is null. `T` is the caller's own knowledge
 * of the measure's shape (`number[]` for `peaks`, `Spectrum` for `spectrum`,
 * …) — the registry itself lives on the server.
 */
export function useTrackAudioMeasure<T>(
  trackAudioId: number | null,
  measure: MeasureName
): T | null {
  return measurementFor<T>(measure).use(trackAudioId);
}

/** Typed status (`idle`, `loading`, `ready`, `error`) and retry handle for one measure. */
export function useTrackAudioMeasureStatus<T>(
  trackAudioId: number | null,
  measure: MeasureName
): MeasurementStatusResult<T> {
  return measurementFor<T>(measure).useStatus(trackAudioId);
}

/** Every stored value for one measure among `trackAudioIds` that has landed,
 *  on one subscription, for a block that draws a whole version list at once. */
export function useTrackAudioMeasures<T>(
  trackAudioIds: number[],
  measure: MeasureName
): ReadonlyMap<number, T> {
  return measurementFor<T>(measure).useMany(trackAudioIds);
}

/** The pair a diff read is keyed on, or null when either side is missing one. */
const diffPairKey = (trackAudioId: number | null, otherId: number | null) =>
  trackAudioId === null || otherId === null
    ? null
    : `${trackAudioId}:${otherId}`;

type DiffHookState = MeasurementState<TrackAudioDiff> & {
  pair: string | null;
};

function initialDiffState(pair: string | null): DiffHookState {
  if (pair === null) {
    return { pair: null, status: "idle", data: null, error: null };
  }
  return { pair, status: "loading", data: null, error: null };
}

/**
 * Typed status (`idle`, `loading`, `ready`, `unavailable`, `error`) and retry
 * handle for the stored comparison between two versions of the same track.
 * A `null` server response is terminal (`unavailable`), with no polling loop.
 */
export function useTrackAudioDiffStatus(
  trackAudioId: number | null,
  otherId: number | null
): MeasurementStatusResult<TrackAudioDiff> {
  const pair = diffPairKey(trackAudioId, otherId);
  const [state, setState] = useState<DiffHookState>(() =>
    initialDiffState(pair)
  );
  const [attempt, setAttempt] = useState(0);

  // A new pair's diff has not loaded yet; setting this during render (rather
  // than in the effect below) avoids the extra committed frame a reset in the
  // effect would otherwise force.
  if (state.pair !== pair) setState(initialDiffState(pair));

  useEffect(() => {
    if (pair === null || trackAudioId === null || otherId === null) return;

    let cancelled = false;
    void clientGetTrackAudioDiff(trackAudioId, otherId).then(
      (result) => {
        if (cancelled) return;
        if (result === null) {
          setState((prev) =>
            prev.pair === pair
              ? { pair, status: "unavailable", data: null, error: null }
              : prev
          );
          return;
        }
        if (isActionError(result)) {
          setState((prev) =>
            prev.pair === pair
              ? { pair, status: "error", data: null, error: result.error }
              : prev
          );
          return;
        }
        setState((prev) =>
          prev.pair === pair
            ? { pair, status: "ready", data: result, error: null }
            : prev
        );
      },
      (error) => {
        if (cancelled) return;
        const message =
          error instanceof Error && error.message
            ? error.message
            : "Could not load version changes";
        setState((prev) =>
          prev.pair === pair
            ? { pair, status: "error", data: null, error: message }
            : prev
        );
      }
    );
    return () => {
      cancelled = true;
    };
  }, [pair, trackAudioId, otherId, attempt]);

  const retry = useCallback(() => {
    if (pair === null) return;
    setState(initialDiffState(pair));
    setAttempt((n) => n + 1);
  }, [pair]);

  const active = state.pair === pair ? state : initialDiffState(pair);
  if (active.status === "ready") {
    return { status: "ready", data: active.data, error: null, retry };
  }
  if (active.status === "error") {
    return { status: "error", data: null, error: active.error, retry };
  }
  if (active.status === "unavailable") {
    return { status: "unavailable", data: null, error: null, retry };
  }
  if (active.status === "loading") {
    return { status: "loading", data: null, error: null, retry };
  }
  return { status: "idle", data: null, error: null, retry };
}

/**
 * The stored comparison between two versions of the same track, null until it
 * loads, resolves to nothing, or either id is null. Unlike a measure, a
 * missing diff is the server's real answer rather than a queued job, so this
 * is a plain fetch with no retry ladder.
 *
 * @public
 */
export function useTrackAudioDiff(
  trackAudioId: number | null,
  otherId: number | null
): TrackAudioDiff | null {
  return useTrackAudioDiffStatus(trackAudioId, otherId).data;
}
