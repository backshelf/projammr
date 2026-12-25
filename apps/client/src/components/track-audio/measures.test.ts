import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  jest,
  mock,
} from "bun:test";
import { createFinishWatch } from "@/components/jobs/jobs-poll";
import { ANALYSIS_KINDS } from "@/components/track-audio/analysis-kinds";
import type { Job, JobKind, JobStatus } from "@workspace/api/api";
import { advanceTimersByTimeAsync } from "@workspace/test/timers";

// The module is the hooks' home as well as the cache's; the hooks' provider
// has no place in a test that only drives the cache.
mock.module("@/components/jobs/JobsProvider", () => ({
  JobsProvider: ({ children }: { children: unknown }) => children,
  useJobsFinish: () => {},
  useJobsDrain: () => {},
  useJob: () => undefined,
  useJobsLoaded: () => true,
}));

const getMeasure = mock();
const getDiff = mock();
mock.module("@/lib/client-api", () => ({
  clientGetTrackAudioMeasure: getMeasure,
  clientGetTrackAudioDiff: getDiff,
}));

const {
  createMeasurementStore,
  loadTrackAudioMeasure,
  measurementKey,
  MEASUREMENT_RETRY_DELAYS_MS,
  useTrackAudioDiffStatus,
  useTrackAudioMeasureStatus,
} = await import("./measures");

const fetchOne = mock();
const job = (id: number, kind: JobKind, status: JobStatus) =>
  ({ id, kind, status }) as Job;
const newStore = () => createMeasurementStore(fetchOne, "Not measured yet");

describe("createMeasurementStore", () => {
  beforeEach(() => {
    jest.useFakeTimers();
    fetchOne.mockReset();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it("retries a 404 at 3, 6, 12 and 24 seconds until the value arrives", async () => {
    fetchOne
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce([0.1, 0.2]);

    const value = newStore().load(1);
    await advanceTimersByTimeAsync(0);
    expect(fetchOne).toHaveBeenCalledTimes(1);

    for (const [index, delay] of MEASUREMENT_RETRY_DELAYS_MS.entries()) {
      await advanceTimersByTimeAsync(delay - 1);
      expect(fetchOne).toHaveBeenCalledTimes(index + 1);
      await advanceTimersByTimeAsync(1);
      expect(fetchOne).toHaveBeenCalledTimes(index + 2);
    }

    await expect(value).resolves.toEqual([0.1, 0.2]);
    expect(MEASUREMENT_RETRY_DELAYS_MS).toEqual([3000, 6000, 12000, 24000]);
  });

  it("gives up after four retries and lets the next call start over", async () => {
    fetchOne.mockResolvedValue(null);
    const store = newStore();

    const value = store.load(2);
    // Handled now so the rejection is not reported as unhandled while the
    // timers run; bun's `rejects` blocks until the promise settles, so it can
    // only be asserted once they have.
    value.catch(() => {});
    await advanceTimersByTimeAsync(3000 + 6000 + 12000 + 24000);
    await expect(value).rejects.toThrow("Not measured yet");
    expect(fetchOne).toHaveBeenCalledTimes(5);

    fetchOne.mockResolvedValueOnce([0.5]);
    await expect(store.load(2)).resolves.toEqual([0.5]);
  });

  it("does not retry any other error", async () => {
    fetchOne.mockResolvedValue({ error: "Forbidden" });

    await expect(newStore().load(3)).rejects.toThrow("Forbidden");
    expect(fetchOne).toHaveBeenCalledTimes(1);
  });

  it("shares one request between callers and serves later ones from cache", async () => {
    fetchOne.mockResolvedValue([0.3]);
    const store = newStore();

    const [first, second] = await Promise.all([store.load(4), store.load(4)]);
    await store.load(4);

    expect(first).toEqual([0.3]);
    expect(second).toBe(first);
    expect(fetchOne).toHaveBeenCalledTimes(1);
  });

  it("grows the snapshot as values land and hands the same map back until one does", async () => {
    fetchOne.mockResolvedValueOnce([0.1]).mockResolvedValueOnce([0.2]);
    const store = newStore();
    const key = measurementKey([5, 6]);

    const empty = store.snapshot(key);
    expect(empty.size).toBe(0);
    expect(store.snapshot(key)).toBe(empty);

    await store.load(5);
    expect(store.snapshot(key).size).toBe(1);
    await store.load(6);
    expect([...store.snapshot(key)]).toEqual([
      [5, [0.1]],
      [6, [0.2]],
    ]);
  });

  it("asks once per missing id and leaves the loaded ones alone", async () => {
    fetchOne.mockResolvedValue([0.4]);
    const store = newStore();
    await store.load(7);

    store.loadMissing(measurementKey([7, 8, 9]));
    await advanceTimersByTimeAsync(0);

    expect(fetchOne).toHaveBeenCalledTimes(3);
    expect(fetchOne.mock.calls.map(([id]) => id)).toEqual([7, 8, 9]);
  });

  it("fills in a value that lands after the ladder ran out once its version's job finishes, while other analysis still runs", async () => {
    fetchOne.mockResolvedValue(null);
    const store = newStore();
    const key = measurementKey([13]);
    const observe = createFinishWatch(ANALYSIS_KINDS, () =>
      store.loadMissing(key)
    );
    const backfill = job(1, "audio_backfill", "running");

    store.loadMissing(key);
    observe([job(2, "audio_analysis", "running"), backfill]);
    await advanceTimersByTimeAsync(3000 + 6000 + 12000 + 24000);
    expect(fetchOne).toHaveBeenCalledTimes(5);
    expect(store.snapshot(key).size).toBe(0);

    fetchOne.mockResolvedValue([0.8]);
    // Version 13's own job is done; the project's backfill is still going.
    observe([backfill]);
    await advanceTimersByTimeAsync(0);

    expect(store.snapshot(key).get(13)).toEqual([0.8]);
  });

  it("reads once more when a job finishes while the ladder's last read is out", async () => {
    let answer: (value: null) => void = () => {};
    fetchOne
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(null)
      .mockImplementationOnce(
        () => new Promise<null>((resolve) => (answer = resolve))
      )
      .mockResolvedValue([0.9]);
    const store = newStore();
    const key = measurementKey([14]);

    store.loadMissing(key);
    await advanceTimersByTimeAsync(3000 + 6000 + 12000 + 24000);
    expect(fetchOne).toHaveBeenCalledTimes(5);

    // The read was answered from the database before the job stored its
    // result, and its 404 reaches the page only after the job has finished.
    store.loadMissing(key);
    answer(null);
    await advanceTimersByTimeAsync(0);

    expect(fetchOne).toHaveBeenCalledTimes(6);
    expect(store.snapshot(key).get(14)).toEqual([0.9]);
  });

  it("notifies its subscribers when a value lands, and stops after unsubscribe", async () => {
    fetchOne.mockResolvedValue([0.7]);
    const store = newStore();
    const listener = mock();

    const unsubscribe = store.subscribe(listener);
    await store.load(11);
    expect(listener).toHaveBeenCalledTimes(1);

    unsubscribe();
    await store.load(12);
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it("evicts least-recently-used entries once maxEntries is exceeded", async () => {
    fetchOne.mockImplementation(async (id: number) => [id / 10]);
    const store = createMeasurementStore(fetchOne, "missing", {
      maxEntries: 2,
    });

    await store.load(1);
    await store.load(2);
    // Touch id 1 so id 2 becomes least recently used.
    await store.load(1);
    await store.load(3);

    expect(fetchOne).toHaveBeenCalledTimes(3);

    // id 1 is still cached; id 2 was evicted and must re-fetch.
    await store.load(1);
    expect(fetchOne).toHaveBeenCalledTimes(3);

    await store.load(2);
    expect(fetchOne).toHaveBeenCalledTimes(4);
  });

  it("tracks typed idle, loading, ready, and error states with retry recovery", async () => {
    const store = newStore();
    expect(store.stateSnapshot(null)).toEqual({
      status: "idle",
      data: null,
      error: null,
    });
    expect(store.stateSnapshot(30)).toEqual({
      status: "loading",
      data: null,
      error: null,
    });

    fetchOne.mockResolvedValueOnce({ error: "Analysis service unavailable" });
    await expect(store.load(30)).rejects.toThrow(
      "Analysis service unavailable"
    );

    const errSnap = store.stateSnapshot(30);
    expect(errSnap).toEqual({
      status: "error",
      data: null,
      error: "Analysis service unavailable",
    });
    // Referentially stable across reads at the same store version.
    expect(store.stateSnapshot(30)).toBe(errSnap);

    let resolveRetry: (value: number[]) => void = () => {};
    fetchOne.mockImplementationOnce(
      () => new Promise<number[]>((resolve) => (resolveRetry = resolve))
    );
    const listener = mock();
    const unsub = store.subscribe(listener);

    store.retry(30);
    expect(store.stateSnapshot(30)).toEqual({
      status: "loading",
      data: null,
      error: null,
    });
    expect(listener).toHaveBeenCalledTimes(1);

    resolveRetry([0.42]);
    await advanceTimersByTimeAsync(0);

    const readySnap = store.stateSnapshot(30);
    expect(readySnap).toEqual({
      status: "ready",
      data: [0.42],
      error: null,
    });
    expect(store.stateSnapshot(30)).toBe(readySnap);
    expect(listener).toHaveBeenCalledTimes(2);
    unsub();
  });
});

describe("loadTrackAudioMeasure", () => {
  beforeEach(() => {
    getMeasure.mockReset();
  });

  it("fetches measures by name and keeps each measure's cache separate for the same version", async () => {
    const curve = { hz: [20, 200, 2000], db: [-40, -40, -40] };
    getMeasure.mockImplementation((_id: number, measure: string) =>
      Promise.resolve(measure === "peaks" ? [0.3] : curve)
    );

    const [peaks, spectrum] = await Promise.all([
      loadTrackAudioMeasure(21, "peaks"),
      loadTrackAudioMeasure(21, "spectrum"),
    ]);

    expect(peaks).toEqual([0.3]);
    expect(spectrum).toEqual(curve);
    expect(getMeasure).toHaveBeenCalledWith(21, "peaks");
    expect(getMeasure).toHaveBeenCalledWith(21, "spectrum");
    expect(getMeasure).toHaveBeenCalledTimes(2);
  });
});

describe("useTrackAudioMeasureStatus", () => {
  beforeEach(() => {
    getMeasure.mockReset();
  });

  afterEach(cleanup);

  it("exposes idle, loading, error, and retry recovery to ready", async () => {
    const { result: idleResult } = renderHook(() =>
      useTrackAudioMeasureStatus<number[]>(null, "loudnessCurve")
    );
    expect(idleResult.current.status).toBe("idle");

    getMeasure.mockResolvedValueOnce({ error: "Server busy" });
    const { result } = renderHook(() =>
      useTrackAudioMeasureStatus<number[]>(9001, "loudnessCurve")
    );
    expect(result.current.status).toBe("loading");

    await waitFor(() => {
      expect(result.current.status).toBe("error");
    });
    expect(result.current.error).toBe("Server busy");

    getMeasure.mockResolvedValueOnce([-14, -12]);
    act(() => {
      result.current.retry();
    });
    expect(result.current.status).toBe("loading");

    await waitFor(() => {
      expect(result.current.status).toBe("ready");
    });
    expect(result.current.data).toEqual([-14, -12]);
  });
});

describe("useTrackAudioDiffStatus", () => {
  beforeEach(() => {
    getDiff.mockReset();
  });

  afterEach(cleanup);

  it("transitions to terminal unavailable on null without polling", async () => {
    getDiff.mockResolvedValueOnce(null);

    const { result } = renderHook(() => useTrackAudioDiffStatus(10, 11));
    expect(result.current.status).toBe("loading");

    await waitFor(() => {
      expect(result.current.status).toBe("unavailable");
    });
    expect(result.current.data).toBeNull();
    expect(getDiff).toHaveBeenCalledTimes(1);
  });

  it("transitions to error on ActionError and recovers on retry", async () => {
    getDiff.mockResolvedValueOnce({ error: "Could not compute diff" });

    const { result } = renderHook(() => useTrackAudioDiffStatus(20, 21));
    await waitFor(() => {
      expect(result.current.status).toBe("error");
    });
    expect(result.current.error).toBe("Could not compute diff");

    const diffPayload = {
      fromId: 20,
      toId: 21,
      aligned: true,
      offsetMs: 0,
      analysisVersion: 1,
      change: [0.2, 0.5],
      loudnessDelta: [0.1, -0.2],
      summary: {
        changedSeconds: 4,
        changedShare: 0.25,
        loudestChange: null,
      },
    };
    getDiff.mockResolvedValueOnce(diffPayload);

    act(() => {
      result.current.retry();
    });
    expect(result.current.status).toBe("loading");

    await waitFor(() => {
      expect(result.current.status).toBe("ready");
    });
    expect(result.current.data).toEqual(diffPayload);
    expect(getDiff).toHaveBeenCalledTimes(2);
  });
});
