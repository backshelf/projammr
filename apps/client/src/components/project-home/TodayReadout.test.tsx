import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, mock } from "bun:test";
import type { ProjectToday } from "@workspace/api/api";
import type { ActionError } from "@workspace/api/lib/action-result";

mock.module("@/components/project-home/WeekStrip", () => ({
  WeekStrip: () => (
    <div data-testid="week-strip" data-slot="week-strip-stub">
      no saves in the last 7 days
    </div>
  ),
}));
mock.module("@/components/jobs/JobsProvider", () => ({
  useProjectJobs: () => [],
}));
mock.module("@/lib/settings/provider", () => ({
  useSetting: () => 24,
}));

const { TodayReadout } = await import("./TodayReadout");

afterEach(cleanup);

function makeToday(overrides: Partial<ProjectToday> = {}): ProjectToday {
  return {
    readAt: "2026-06-10T12:00:00.000Z",
    since: "2026-06-08T12:00:00.000Z",
    sinceLastVisit: true,
    counts: { renders: 2, renderedTracks: 1, saves: 1, comments: 0 },
    renders: [],
    saves: [],
    comments: [],
    recentWork: [],
    lastSave: null,
    quiet: { tracks: [], total: 0 },
    unassignedSets: { sessions: [], total: 0 },
    missingSamples: 0,
    ...overrides,
  };
}

const EMPTY_TODAY: ProjectToday = makeToday({
  counts: { renders: 0, renderedTracks: 0, saves: 0, comments: 0 },
});

describe("TodayReadout", () => {
  it("counts no saves for a project dit has never saved to", async () => {
    await act(async () => {
      render(
        <TodayReadout
          projectId={1}
          today={Promise.resolve(makeToday())}
          hasSaves={false}
        />
      );
    });

    expect(screen.queryByTestId("week-strip")).toBeNull();
    expect(screen.getByText(/2 new versions/i)).toBeTruthy();
  });

  it("renders a height-matched aria-hidden fallback below WeekStrip while today is pending", async () => {
    const pending = new Promise<ProjectToday | ActionError>(() => {});
    let container!: HTMLElement;
    await act(async () => {
      ({ container } = render(<TodayReadout projectId={1} today={pending} />));
    });

    expect(
      container.querySelector('[data-slot="week-strip-stub"]')
    ).not.toBeNull();
    const fallback = container.querySelector(
      '[data-slot="today-sentence-fallback"]'
    );
    expect(fallback).not.toBeNull();
    expect(fallback?.tagName).toBe("P");
    expect(fallback?.getAttribute("aria-hidden")).toBe("true");
    expect(fallback?.className).toContain("text-body");
  });

  it("replaces the fallback with the resolved today sentence", async () => {
    let resolveToday!: (value: ProjectToday | ActionError) => void;
    const today = new Promise<ProjectToday | ActionError>((resolve) => {
      resolveToday = resolve;
    });

    let container!: HTMLElement;
    await act(async () => {
      ({ container } = render(<TodayReadout projectId={1} today={today} />));
    });

    expect(
      container.querySelector('[data-slot="today-sentence-fallback"]')
    ).not.toBeNull();

    await act(async () => {
      resolveToday(makeToday());
    });

    expect(
      container.querySelector('[data-slot="today-sentence-fallback"]')
    ).toBeNull();
    expect(
      screen.getByText("2 new versions and 1 save since your last visit")
    ).not.toBeNull();
  });

  it("handles an ActionError result cleanly after suspending", async () => {
    const errored: Promise<ProjectToday | ActionError> = Promise.resolve({
      error: "Failed to load",
    });

    let container!: HTMLElement;
    await act(async () => {
      ({ container } = render(<TodayReadout projectId={1} today={errored} />));
    });

    expect(
      container.querySelector('[data-slot="today-sentence-fallback"]')
    ).toBeNull();
    expect(container.querySelector("p.text-body")).not.toBeNull();
  });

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
      expect(
        screen.getByText("nothing new since your last visit")
      ).toBeTruthy();
    });
    expect(
      screen.queryByText("Ready for your first session or audio version")
    ).toBeNull();
  });
});
