import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, mock } from "bun:test";
import type { ProjectToday } from "@workspace/api/api";
import type { ActionError } from "@workspace/api/lib/action-result";

mock.module("@/components/project-home/WeekStrip", () => ({
  WeekStrip: () => <div data-slot="week-strip-stub" />,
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
    counts: { renders: 2, saves: 1 },
    renders: [],
    saves: [],
    quiet: { tracks: [], total: 0 },
    unassignedSets: { sessions: [], total: 0 },
    missingSamples: 0,
    ...overrides,
  };
}

describe("TodayReadout", () => {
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
    expect(screen.getByText(/2 renders/i)).not.toBeNull();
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
});
