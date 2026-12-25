import { describe, expect, it } from "bun:test";
import type { Job } from "@workspace/api/api";
import {
  convertOutcome,
  isConvertRequestRunning,
  shouldSettleConvertRequest,
} from "@/components/uploads/convert-outcome";

const job = (overrides: Partial<Job> = {}) =>
  ({
    id: 1,
    kind: "convert",
    status: "running",
    percent: 0,
    steps: [],
    stepIndex: null,
    stepPercent: null,
    queuePosition: null,
    label: "Converting",
    subjectLabel: null,
    trackId: null,
    result: null,
    error: null,
    startedAt: null,
    finishedAt: null,
    ...overrides,
  }) as Job;

describe("convertOutcome", () => {
  it("maps pending, running, done (including empty result), failed, and cancelled jobs", () => {
    expect(convertOutcome(undefined)).toEqual({ kind: "pending" });
    expect(convertOutcome(job({ status: "running", percent: 63.4 }))).toEqual({
      kind: "running",
      percent: 63,
    });
    const result = { url: "converted.mp3", name: "converted.mp3" };
    expect(convertOutcome(job({ status: "done", result }))).toEqual({
      kind: "done",
      output: result,
    });
    expect(convertOutcome(job({ status: "done", result: null }))).toEqual({
      kind: "done",
      output: {},
    });
  });

  it("treats failed and cancelled jobs as failed with a fallback message", () => {
    expect(
      convertOutcome(job({ status: "failed", error: "ffmpeg exited 1" }))
    ).toEqual({ kind: "failed", message: "ffmpeg exited 1" });
    expect(convertOutcome(job({ status: "failed", error: null }))).toEqual({
      kind: "failed",
      message: "Conversion failed.",
    });
    expect(convertOutcome(job({ status: "cancelled" }))).toEqual({
      kind: "failed",
      message: "The conversion was cancelled.",
    });
  });
});

describe("isConvertRequestRunning", () => {
  it("is running while active or pending-untracked, but stops for a pending outcome already tracked once", () => {
    expect(
      isConvertRequestRunning({ kind: "running", percent: 10 }, true)
    ).toBe(true);
    expect(isConvertRequestRunning({ kind: "pending" }, false)).toBe(true);
    // A server can hand back a job that already finished and lingered out of
    // the live map — a stale pending from `useTrackedJob`, not still in flight.
    expect(isConvertRequestRunning({ kind: "pending" }, true)).toBe(false);
    expect(isConvertRequestRunning({ kind: "done", output: {} }, true)).toBe(
      false
    );
    expect(isConvertRequestRunning(null, false)).toBe(false);
  });
});

describe("shouldSettleConvertRequest", () => {
  const request = { jobId: 1, requestId: 1 };

  it("settles a request once when done and ignores pending, running, or duplicate updates", () => {
    expect(shouldSettleConvertRequest(request, { kind: "pending" }, null)).toBe(
      false
    );
    expect(
      shouldSettleConvertRequest(
        request,
        { kind: "running", percent: 50 },
        null
      )
    ).toBe(false);
    expect(
      shouldSettleConvertRequest(request, { kind: "done", output: {} }, null)
    ).toBe(true);
    // Reconnect/snapshot updates must not re-download or re-toast.
    expect(
      shouldSettleConvertRequest(
        request,
        { kind: "done", output: {} },
        request.requestId
      )
    ).toBe(false);
  });

  it("settles a later request that reuses the same already-done job id", () => {
    const secondRequest = { jobId: request.jobId, requestId: 2 };
    expect(
      shouldSettleConvertRequest(
        secondRequest,
        { kind: "done", output: {} },
        request.requestId
      )
    ).toBe(true);
  });
});
