import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, mock } from "bun:test";
import type { ProjectToday } from "@workspace/api/api";

mock.module("@/components/jobs/JobsProvider", () => ({
  useProjectJobs: () => [],
}));

mock.module("@/lib/settings/provider", () => ({
  useSetting: () => 24,
}));

mock.module("@/components/project-home/WeekStrip", () => ({
  WeekStrip: () => (
    <div data-testid="week-strip">no saves in the last 7 days</div>
  ),
}));

const { TodayReadout } = await import("./TodayReadout");

const EMPTY_TODAY: ProjectToday = {
  counts: { renders: 0, saves: 0 },
  renders: [],
  saves: [],
  quiet: { total: 0, tracks: [] },
  unassignedSets: { total: 0, sessions: [] },
} as unknown as ProjectToday;

afterEach(() => {
  cleanup();
});

describe("TodayReadout", () => {
  it("suppresses WeekStrip and nothing-new copy when the project is empty", () => {
    render(
      <TodayReadout
        projectId={5}
        today={Promise.resolve(EMPTY_TODAY)}
        empty={true}
      />
    );

    expect(
      screen.getByText("Ready for your first session or audio version")
    ).toBeTruthy();
    expect(screen.queryByTestId("week-strip")).toBeNull();
    expect(screen.queryByText(/nothing new/i)).toBeNull();
  });

  it("renders WeekStrip and todaySentence when the project is not empty", async () => {
    await act(async () => {
      render(
        <TodayReadout
          projectId={5}
          today={Promise.resolve(EMPTY_TODAY)}
          empty={false}
        />
      );
    });

    expect(screen.getByTestId("week-strip")).toBeTruthy();
    await waitFor(() => {
      expect(screen.getByText("nothing new since yesterday")).toBeTruthy();
    });
    expect(
      screen.queryByText("Ready for your first session or audio version")
    ).toBeNull();
  });
});
