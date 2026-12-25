import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import type { HeatmapDay, ProjectToday } from "@workspace/api/api";
import { FormatProvider } from "@workspace/ui/components/format-provider";
import { DEFAULT_FORMAT_PREFS } from "@workspace/ui/lib/formatters";
import { afterEach, describe, expect, it } from "bun:test";
import { yearHeatmapQuery } from "@/lib/heatmap-range";
import { WeekStrip } from "./WeekStrip";

afterEach(cleanup);

const DAY_MS = 24 * 60 * 60 * 1000;
const dayAgo = (days: number, saves: number) =>
  ({
    day: new Date(Date.now() - days * DAY_MS).toISOString().slice(0, 10),
    saves,
  }) as HeatmapDay;

const draw = (lastSave: ProjectToday["lastSave"]) =>
  act(async () => {
    render(
      <FormatProvider prefs={DEFAULT_FORMAT_PREFS} zone="UTC" renderedAt={0}>
        <WeekStrip
          projectId={5}
          today={Promise.resolve({ lastSave } as ProjectToday)}
          initialHeatmap={Promise.resolve({
            days: [dayAgo(90, 3), dayAgo(1, 2)],
            query: yearHeatmapQuery("UTC"),
          })}
        />
      </FormatProvider>
    );
  });

describe("WeekStrip", () => {
  it("counts the week's days and opens the set saved last", async () => {
    await draw({
      sessionId: 31,
      sessionName: "Low Tide v3",
      savedAt: new Date(Date.now() - DAY_MS).toISOString(),
    });
    expect(screen.getByText(/saved 1 of the last 7 days/)).toBeTruthy();
    expect(
      screen.getByRole("link", { name: /last save/ }).getAttribute("href")
    ).toBe("/project/5/session/31");
  });

  it("shows the year behind the week when asked", async () => {
    await draw(null);
    expect(screen.queryByRole("link")).toBeNull();
    const grids = () =>
      document.querySelectorAll('[data-slot="heatmap-scroll"]').length;
    expect(grids()).toBe(1);
    fireEvent.click(screen.getByRole("button", { name: "Past year" }));
    expect(grids()).toBe(2);
  });
});
