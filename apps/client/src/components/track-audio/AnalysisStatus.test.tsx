import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, describe, expect, it, mock } from "bun:test";
import { ProjectProvider } from "@/hooks/use-project-role";
import { effectiveSettings } from "@/lib/settings/effective";
import { SettingsProvider } from "@/lib/settings/provider";
import type { Job, MemberRole, TrackAudioWithAsset } from "@workspace/api/api";

const analyseTrackAudio = mock<
  (id: number) => Promise<{ jobId: number } | { error: string }>
>(async () => ({ jobId: 9 }));
mock.module("@/actions/track-audios", () => ({ analyseTrackAudio }));
const toastError = mock();
mock.module("sonner", () => ({ toast: { error: toastError } }));

let jobs: Partial<Job>[] = [];
mock.module("@/components/jobs/JobsProvider", () => ({
  useProjectJobs: () => jobs,
  useJob: (id: number) => jobs.find((job) => job.id === id),
  useJobsLoaded: () => false,
}));

const { AnalysisStatus } = await import("./AnalysisStatus");

const audio = (over: object = {}) =>
  ({
    id: 5,
    version: 2,
    lufs: null,
    analysisOutstanding: true,
    ...over,
  }) as TrackAudioWithAsset;

function view({
  auto = false,
  role = "editor" as MemberRole,
  version = audio(),
} = {}) {
  const { values, ...rest } = effectiveSettings({}, "v1");
  return render(
    <ProjectProvider project={{ id: 1, name: "Demo", role }}>
      <SettingsProvider
        initial={{
          ...rest,
          values: { ...values, "project-audio.autoAnalyse": auto },
        }}
        userId="u1"
      >
        <AnalysisStatus audio={version} />
      </SettingsProvider>
    </ProjectProvider>
  );
}

afterEach(() => {
  cleanup();
  jobs = [];
  analyseTrackAudio.mockClear();
  toastError.mockClear();
});

describe("AnalysisStatus", () => {
  it("says measuring while analysis is on, or a job is on this version", () => {
    view({ auto: true });
    expect(screen.getByText("measuring…")).toBeTruthy();
    cleanup();

    jobs = [{ id: 1, kind: "audio_analysis", subjectId: 5, status: "running" }];
    view();
    expect(screen.getByText("measuring…")).toBeTruthy();
  });

  it("says a version nothing will measure is not analysed, and starts it on request", async () => {
    jobs = [{ id: 1, kind: "audio_analysis", subjectId: 6, status: "running" }];
    view();
    expect(screen.queryByText("measuring…")).toBeNull();
    expect(screen.getByText("Not analysed")).toBeTruthy();

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Analyse now" }));
    });
    expect(analyseTrackAudio).toHaveBeenCalledWith(5);
    expect(screen.getByText("measuring…")).toBeTruthy();
  });

  it("offers another go after a failed analysis, even where analysis is on", () => {
    jobs = [{ id: 1, kind: "audio_analysis", subjectId: 5, status: "failed" }];
    view({ auto: true });
    expect(screen.getByRole("button", { name: "Analyse now" })).toBeTruthy();
  });

  it("says why it could not start", async () => {
    analyseTrackAudio.mockResolvedValueOnce({ error: "Queue is full" });
    view();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Analyse now" }));
    });
    expect(toastError).toHaveBeenCalledWith(
      "Couldn't analyse v2: Queue is full"
    );
    expect(screen.getByRole("button", { name: "Analyse now" })).toBeTruthy();
  });

  it("gives a viewer the state without the action", () => {
    view({ role: "viewer" });
    expect(screen.getByText("Not analysed")).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
  });
});
