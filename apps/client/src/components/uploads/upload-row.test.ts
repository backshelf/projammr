import { describe, expect, it } from "bun:test";
import type { Job } from "@workspace/api/api";
import {
  uploadRowPhase,
  uploadRowShouldClose,
  uploadRowText,
} from "@/components/uploads/upload-row";

const job = (overrides: Partial<Job> = {}) =>
  ({
    id: 1,
    kind: "audio_analysis",
    status: "running",
    percent: 40,
    steps: [],
    stepIndex: null,
    stepPercent: null,
    queuePosition: null,
    label: "Analysing audio",
    subjectLabel: null,
    trackId: null,
    error: null,
    startedAt: null,
    finishedAt: null,
    ...overrides,
  }) as Job;

describe("uploadRowPhase", () => {
  it("tracks byte transfer states before any background job completes", () => {
    expect(
      uploadRowPhase({
        status: "uploading",
        jobId: 7,
        job: undefined,
        hasTrackedJob: false,
      })
    ).toBe("uploading");
    expect(
      uploadRowPhase({
        status: "attaching",
        jobId: undefined,
        job: undefined,
        hasTrackedJob: false,
      })
    ).toBe("attaching");
    expect(
      uploadRowPhase({
        status: "error",
        jobId: undefined,
        job: undefined,
        hasTrackedJob: false,
      })
    ).toBe("failed");
    expect(
      uploadRowPhase({
        status: "completed",
        jobId: undefined,
        job: undefined,
        hasTrackedJob: false,
      })
    ).toBe("done");
  });

  it("follows a queued or running job until it lingers out of the map", () => {
    expect(
      uploadRowPhase({
        status: "completed",
        jobId: 7,
        job: undefined,
        hasTrackedJob: false,
      })
    ).toBe("following");
    expect(
      uploadRowPhase({
        status: "completed",
        jobId: 7,
        job: job({ status: "running" }),
        hasTrackedJob: true,
      })
    ).toBe("following");
    expect(
      uploadRowPhase({
        status: "completed",
        jobId: 7,
        job: undefined,
        hasTrackedJob: true,
      })
    ).toBe("done");
  });

  it("fails immediately when the followed job fails", () => {
    expect(
      uploadRowPhase({
        status: "completed",
        jobId: 7,
        job: job({ status: "failed" }),
        hasTrackedJob: true,
      })
    ).toBe("failed");
  });
});

describe("uploadRowShouldClose", () => {
  it("closes only once a followed job has lingered out, keeping plain, active, and failed rows open", () => {
    expect(
      uploadRowShouldClose({ phase: "done", jobId: 7, hasTrackedJob: true })
    ).toBe(true);
    expect(
      uploadRowShouldClose({
        phase: "done",
        jobId: undefined,
        hasTrackedJob: false,
      })
    ).toBe(false);
    expect(
      uploadRowShouldClose({
        phase: "following",
        jobId: 7,
        hasTrackedJob: true,
      })
    ).toBe(false);
    expect(
      uploadRowShouldClose({
        phase: "attaching",
        jobId: undefined,
        hasTrackedJob: false,
      })
    ).toBe(false);
    expect(
      uploadRowShouldClose({ phase: "failed", jobId: 7, hasTrackedJob: true })
    ).toBe(false);
  });
});

describe("uploadRowText", () => {
  it("renders attaching label without a progress percentage", () => {
    expect(
      uploadRowText({
        phase: "attaching",
        progress: 1,
        job: undefined,
        now: 0,
      })
    ).toEqual({ caption: "ATTACHING", stepLine: null, percent: null });

    expect(
      uploadRowText({
        phase: "attaching",
        progress: 1,
        job: undefined,
        now: 0,
        attachingLabel: "ATTACHING TO TRACK",
      })
    ).toEqual({
      caption: "ATTACHING TO TRACK",
      stepLine: null,
      percent: null,
    });
  });

  it("prefers explicit error reason on failed rows before falling back to job error or generic copy", () => {
    expect(
      uploadRowText({
        phase: "failed",
        progress: 0,
        job: undefined,
        now: 0,
        error: "Network connection lost",
      })
    ).toEqual({
      caption: "Network connection lost",
      stepLine: null,
      percent: null,
    });

    expect(
      uploadRowText({
        phase: "failed",
        progress: 1,
        job: job({ status: "failed", error: "Decoder crashed" }),
        now: 0,
      })
    ).toEqual({
      caption: "Decoder crashed",
      stepLine: null,
      percent: null,
    });

    expect(
      uploadRowText({
        phase: "failed",
        progress: 0,
        job: undefined,
        now: 0,
      })
    ).toEqual({
      caption: "Upload failed",
      stepLine: null,
      percent: null,
    });
  });
});
