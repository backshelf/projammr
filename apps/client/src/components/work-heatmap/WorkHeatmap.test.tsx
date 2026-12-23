import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, mock } from "bun:test";

import * as nextNavigation from "next/navigation";

mock.module("next/navigation", () => ({
  ...nextNavigation,
  useRouter: () => ({ push: mock() }),
  usePathname: () => "/project/1",
  useSearchParams: () => new URLSearchParams(),
}));

mock.module("@/hooks/use-heatmap-window", () => ({
  useHeatmapWindow: () => ({
    from: new Date("2025-06-01T00:00:00Z"),
    to: new Date("2026-06-01T00:00:00Z"),
    today: "2026-06-01",
    query: { from: 1, to: 2, tz: "UTC" },
    weekStart: 0 as const,
  }),
}));

mock.module("./RecentSaves", () => ({
  RecentSaves: () => null,
}));

const { WorkHeatmap } = await import("./WorkHeatmap");

afterEach(cleanup);

describe("WorkHeatmap", () => {
  it("wraps filter selects below WORK on phones so narrow viewports never clip horizontally", () => {
    const { container } = render(
      <WorkHeatmap
        projectId={1}
        collections={[]}
        labels={[]}
        daws={[]}
        initialDays={[]}
        initialQuery={{ from: 1, to: 2, tz: "UTC" }}
      />
    );

    expect(screen.getByRole("heading", { name: "WORK" })).toBeTruthy();
    const filters = container.querySelector<HTMLElement>(
      '[data-slot="heatmap-filters"]'
    )!;
    expect(filters.className).toContain("flex-wrap");
    expect(filters.className).toContain("phone:w-full");

    const triggers = filters.querySelectorAll<HTMLElement>(
      '[data-slot="select-trigger"]'
    );
    expect(triggers).toHaveLength(3);
    for (const trigger of triggers) {
      expect(trigger.className).toContain("phone:flex-1");
    }

    expect(
      screen.getByRole("combobox", { name: "Filter by collection" })
    ).toBeTruthy();
    expect(
      screen.getByRole("combobox", { name: "Filter by label" })
    ).toBeTruthy();
    expect(
      screen.getByRole("combobox", { name: "Filter by DAW" })
    ).toBeTruthy();
  });
});
