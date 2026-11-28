import { describe, expect, it, mock } from "bun:test";
import type { Job, JobKind, JobStatus } from "@workspace/api/api";

import {
  applyEvent,
  createDrainWatch,
  createFinishWatch,
  DRAIN_TICK_MS,
  fallbackDelay,
  FALLBACK_POLL_MS,
  IDLE_POLL_MS,
  lingerUntil,
  orderJobs,
  trayIndicator,
} from "./jobs-poll";

const job = (
  id: number,
  overrides: Partial<Job> & { status?: JobStatus; kind?: JobKind } = {}
) =>
  ({
    id,
    kind: "convert",
    status: "running",
    queuePosition: null,
    finishedAt: null,
    startedAt: null,
    ...overrides,
  }) as Job;

describe("applyEvent", () => {
  it("replaces the map wholesale on a snapshot", () => {
    const before = new Map([[9, job(9)]]);
    const after = applyEvent(before, { type: "snapshot", jobs: [job(1)] });

    expect([...after.keys()]).toEqual([1]);
  });

  it("upserts one row on a job event, leaving the rest of the map alone", () => {
    const before = new Map([
      [1, job(1, { status: "queued" })],
      [2, job(2)],
    ]);
    const after = applyEvent(before, {
      type: "job",
      job: job(1, { status: "running" }),
    });

    expect(after.get(1)?.status).toBe("running");
    expect(after.get(2)?.status).toBe("running");
    expect(after).not.toBe(before);
  });
});

describe("lingerUntil", () => {
  it("lingers 4s past finishedAt for done/cancelled rows and returns null for active/failed rows", () => {
    const finishedAt = "2026-09-13T10:00:00.000Z";
    const at = new Date(finishedAt).getTime();

    expect(lingerUntil(job(1, { status: "running" }))).toBeNull();
    expect(lingerUntil(job(1, { status: "queued" }))).toBeNull();
    expect(lingerUntil(job(1, { status: "failed" }))).toBeNull();
    expect(lingerUntil(job(1, { status: "done", finishedAt }))).toBe(at + 4000);
    expect(lingerUntil(job(1, { status: "cancelled", finishedAt }))).toBe(
      at + 4000
    );
  });
});

describe("fallbackDelay", () => {
  it("polls fast when active, slows when idle, and stops while the tab is hidden", () => {
    expect(fallbackDelay({ visible: true, active: true })).toBe(
      FALLBACK_POLL_MS
    );
    expect(fallbackDelay({ visible: true, active: false })).toBe(IDLE_POLL_MS);
    expect(fallbackDelay({ visible: false, active: true })).toBeNull();
    expect(fallbackDelay({ visible: false, active: false })).toBeNull();
  });
});

describe("orderJobs", () => {
  it("orders running first, then queued by position, then lingering, then failed", () => {
    const running = job(1, { status: "running" });
    const queuedFirst = job(2, { status: "queued", queuePosition: 1 });
    const queuedSecond = job(3, { status: "queued", queuePosition: 2 });
    const lingeringDone = job(4, { status: "done" });
    const lingeringCancelled = job(5, { status: "cancelled" });
    const failed = job(6, { status: "failed" });

    const ordered = orderJobs([
      failed,
      queuedSecond,
      lingeringDone,
      running,
      lingeringCancelled,
      queuedFirst,
    ]);

    expect(ordered.map((j) => j.id)).toEqual([1, 2, 3, 5, 4, 6]);
  });
});

describe("createDrainWatch", () => {
  const ANALYSIS: ReadonlySet<JobKind> = new Set([
    "audio_analysis",
    "audio_backfill",
  ]);

  it("fires once when a watched kind drains while ignoring unwatched kinds", () => {
    const onDrain = mock();
    const observe = createDrainWatch(ANALYSIS, onDrain);
    expect(onDrain).not.toHaveBeenCalled();

    observe([job(1, { kind: "audio_analysis" }), job(2, { kind: "convert" })]);
    expect(onDrain).not.toHaveBeenCalled();

    observe([job(2, { kind: "convert" })]);
    observe([]);
    expect(onDrain).toHaveBeenCalledTimes(1);
  });

  it("fires on an empty or lingering-only first read so short jobs are not missed", () => {
    const onEmpty = mock();
    const observeEmpty = createDrainWatch(ANALYSIS, onEmpty);
    observeEmpty([]);
    observeEmpty([]);
    expect(onEmpty).toHaveBeenCalledTimes(1);

    const onDone = mock();
    createDrainWatch(
      ANALYSIS,
      onDone
    )([job(1, { kind: "audio_analysis", status: "done" })]);
    expect(onDone).toHaveBeenCalledTimes(1);
  });
});

describe("createFinishWatch", () => {
  const ANALYSIS: ReadonlySet<JobKind> = new Set([
    "audio_analysis",
    "audio_backfill",
  ]);

  it("fires as watched jobs finish (coalescing same-tick completions) without firing on initial reads", () => {
    const onFinish = mock();
    const observe = createFinishWatch(ANALYSIS, onFinish);

    observe([]);
    expect(onFinish).not.toHaveBeenCalled();

    observe([
      job(1, { kind: "audio_backfill" }),
      job(2, { kind: "audio_analysis", status: "queued" }),
    ]);
    observe([
      job(1, { kind: "audio_backfill" }),
      job(2, { kind: "audio_analysis", status: "done" }),
    ]);
    expect(onFinish).toHaveBeenCalledTimes(1);

    observe([]);
    expect(onFinish).toHaveBeenCalledTimes(2);
  });

  it("ignores queued->running transitions, arrivals, and unwatched kinds", () => {
    const onFinish = mock();
    const observe = createFinishWatch(ANALYSIS, onFinish);

    observe([
      job(1, { kind: "audio_analysis", status: "queued" }),
      job(3, { kind: "convert" }),
    ]);
    observe([
      job(1, { kind: "audio_analysis", status: "running" }),
      job(2, { kind: "audio_analysis", status: "queued" }),
    ]);
    expect(onFinish).not.toHaveBeenCalled();
  });
});

describe("trayIndicator", () => {
  it("prioritizes running over failed, warns on failed, and stays hidden for queued/cancelled", () => {
    expect(
      trayIndicator({
        jobs: [job(1, { status: "running" }), job(2, { status: "failed" })],
        now: 0,
      })
    ).toBe("running");
    expect(
      trayIndicator({ jobs: [job(1, { status: "failed" })], now: 0 })
    ).toBe("failed");
    expect(
      trayIndicator({
        jobs: [job(1, { status: "queued" }), job(2, { status: "cancelled" })],
        now: 0,
      })
    ).toBe("hidden");
  });

  it("ticks drained only for DRAIN_TICK_MS after a done row finishes", () => {
    const finishedAt = "2026-09-13T10:00:00.000Z";
    const at = new Date(finishedAt).getTime();
    const doneRow = [job(1, { status: "done", finishedAt })];

    expect(trayIndicator({ jobs: doneRow, now: at })).toBe("drained");
    expect(trayIndicator({ jobs: doneRow, now: at + DRAIN_TICK_MS - 1 })).toBe(
      "drained"
    );
    expect(trayIndicator({ jobs: doneRow, now: at + DRAIN_TICK_MS })).toBe(
      "hidden"
    );
  });
});
