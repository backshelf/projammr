import { act, cleanup, render, screen } from "@testing-library/react";
import type { Job } from "@workspace/api/api";
import { MotionProvider } from "@workspace/ui/components/motion-provider";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  jest,
  mock,
} from "bun:test";

let currentJobs: Job[] = [];

mock.module("@/components/jobs/JobsProvider", () => ({
  useJobs: () => ({
    loaded: true,
    jobsById: new Map(currentJobs.map((j) => [j.id, j])),
    subscribe: () => () => {},
    cancel: mock(),
    retry: mock(),
    clearFailed: mock(),
  }),
  useProjectJobs: () => currentJobs,
  useJob: () => null,
  useJobsLoaded: () => true,
  useJobDrain: () => {},
}));

mock.module("@/components/jobs/JobList", () => ({
  JobList: () => <div>JobList</div>,
}));

const { JobsTray } = await import("./JobsTray");

beforeEach(() => {
  jest.useFakeTimers();
  jest.setSystemTime(new Date("2026-09-01T00:00:00.000Z"));
  currentJobs = [];
});

afterEach(() => {
  cleanup();
  jest.useRealTimers();
});

describe("JobsTray useDrainTick", () => {
  it("advances past a stale mount-time clock when a done job arrives after its drain window, revealing a failed job", async () => {
    const { rerender } = render(
      <MotionProvider>
        <JobsTray />
      </MotionProvider>
    );

    // Advance wall clock well past mount time while tray is idle.
    jest.setSystemTime(new Date("2026-09-01T00:00:10.000Z"));

    // A done job whose 1s drain window already passed (finished 2s ago) arrives
    // alongside a failed job. Without updating the stale mount-time clock, the
    // tray would stay stuck on "Background jobs complete" ("drained") and mask
    // the failed job warning.
    currentJobs = [
      {
        id: 1,
        status: "done",
        kind: "audio-analysis",
        finishedAt: "2026-09-01T00:00:08.000Z",
      } as unknown as Job,
      {
        id: 2,
        status: "failed",
        kind: "audio-analysis",
        finishedAt: "2026-09-01T00:00:09.000Z",
      } as unknown as Job,
    ];

    rerender(
      <MotionProvider>
        <JobsTray />
      </MotionProvider>
    );

    await act(async () => {
      jest.advanceTimersByTime(10);
    });

    const button = screen.getByRole("button");
    expect(button.getAttribute("aria-label")).toMatch(/failed/i);
  });
});
