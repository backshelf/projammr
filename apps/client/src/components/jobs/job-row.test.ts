import { describe, expect, it } from "bun:test";
import type { Job } from "@workspace/api/api";

import { groupFailures, jobTargetHref, jobsAnnouncement } from "./job-row";

const job = (overrides: Partial<Job> = {}) =>
  ({
    id: 1,
    kind: "audio_analysis",
    status: "running",
    percent: 0,
    steps: [],
    stepIndex: null,
    stepPercent: null,
    queuePosition: null,
    label: "Analysing audio",
    subjectLabel: null,
    trackId: null,
    startedAt: null,
    finishedAt: null,
    ...overrides,
  }) as Job;

describe("groupFailures", () => {
  const failed = (id: number, overrides: Partial<Job> = {}) =>
    job({
      id,
      status: "failed",
      subjectLabel: "nightdrive.mp3",
      stepIndex: 0,
      error: "ffmpeg could not read nightdrive.mp3",
      ...overrides,
    });

  it("collapses the same failure into one group led by its newest job", () => {
    const groups = groupFailures([failed(9), failed(8), failed(7)]);

    expect(groups).toHaveLength(1);
    expect(groups[0]!.job.id).toBe(9);
    expect(groups[0]!.ids).toEqual([9, 8, 7]);
  });

  it("keeps failures apart when the subject, the step or the error differs", () => {
    const groups = groupFailures([
      failed(4),
      failed(3, { subjectLabel: "v2.wav" }),
      failed(2, { stepIndex: 1 }),
      failed(1, { error: "Out of memory" }),
    ]);

    expect(groups.map((group) => group.ids)).toEqual([[4], [3], [2], [1]]);
  });
});

describe("jobsAnnouncement", () => {
  const map = (...jobs: Job[]) => new Map(jobs.map((j) => [j.id, j]));

  it("announces single and batch failures transitioning from active", () => {
    expect(
      jobsAnnouncement(
        map(job({ subjectLabel: "v3 mix.wav" })),
        map(job({ subjectLabel: "v3 mix.wav", status: "failed" }))
      )
    ).toBe("Analysing audio · v3 mix.wav failed");
    expect(
      jobsAnnouncement(
        map(job({ id: 1 }), job({ id: 2, status: "queued" })),
        map(job({ id: 1, status: "failed" }), job({ id: 2, status: "failed" }))
      )
    ).toBe("2 background jobs failed");
  });

  it("announces queue completion only once the last active job finishes", () => {
    expect(
      jobsAnnouncement(
        map(job({ id: 1 }), job({ id: 2, status: "queued" })),
        map(job({ id: 1, status: "done" }), job({ id: 2 }))
      )
    ).toBeNull();
    expect(
      jobsAnnouncement(map(job({ id: 1 })), map(job({ id: 1, status: "done" })))
    ).toBe("Background jobs finished");
  });

  it("stays quiet for jobs it never saw active, as on a project switch", () => {
    const said = jobsAnnouncement(
      map(),
      map(job({ id: 7, status: "failed" }), job({ id: 8, status: "done" }))
    );

    expect(said).toBeNull();
  });
});

describe("jobTargetHref", () => {
  it("opens the song an analysis or a conversion is about, and Assets without one", () => {
    expect(jobTargetHref(job({ projectId: 7, trackId: 42 }))).toBe(
      "/project/7/track/42"
    );
    expect(
      jobTargetHref(job({ projectId: 7, trackId: 42, kind: "convert" }))
    ).toBe("/project/7/track/42");
    expect(jobTargetHref(job({ projectId: 7, trackId: null }))).toContain(
      "/settings/"
    );
  });
});
