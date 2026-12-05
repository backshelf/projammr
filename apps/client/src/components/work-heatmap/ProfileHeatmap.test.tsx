import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, mock } from "bun:test";
import type { UserHeatmapDay } from "@workspace/api/api";

const getMyHeatmapMock = mock<() => Promise<UserHeatmapDay[]>>(async () => [
  { day: "2026-10-01", saves: 3, projects: 1 } as unknown as UserHeatmapDay,
  { day: "2026-10-02", saves: 4, projects: 2 } as unknown as UserHeatmapDay,
]);

mock.module("@/lib/client-api", () => ({
  clientGetMyHeatmap: getMyHeatmapMock,
}));

mock.module("@/hooks/use-heatmap-window", () => ({
  useHeatmapWindow: () => ({
    from: new Date("2025-10-01T00:00:00Z"),
    to: new Date("2026-10-02T00:00:00Z"),
    today: new Date("2026-10-02T00:00:00Z"),
    query: { from: 0, to: 1, tz: "UTC" },
    weekStart: 1,
  }),
}));

mock.module("@workspace/ui/components/heatmap", () => ({
  Heatmap: () => <div data-testid="heatmap" />,
}));

const { ProfileHeatmap } = await import("./ProfileHeatmap");

afterEach(() => {
  cleanup();
  getMyHeatmapMock.mockClear();
});

describe("ProfileHeatmap", () => {
  it("labels peak daily projects accurately instead of claiming a distinct window total", async () => {
    render(<ProfileHeatmap />);

    await waitFor(() => {
      expect(screen.getByText(/up to 2 projects in a day/i)).toBeTruthy();
    });
    expect(screen.queryByText(/across 2 projects/i)).toBeNull();
  });
});
