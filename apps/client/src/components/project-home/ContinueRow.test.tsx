import { cleanup, render, screen } from "@testing-library/react";
import type { ProjectToday } from "@workspace/api/api";
import { FormatProvider } from "@workspace/ui/components/format-provider";
import { DEFAULT_FORMAT_PREFS } from "@workspace/ui/lib/formatters";
import { afterEach, describe, expect, it, mock } from "bun:test";
import type { ReactNode } from "react";

mock.module("@/components/entity-menu/EntityContextMenu", () => ({
  EntityContextMenu: ({ children }: { children: ReactNode }) => children,
}));
const { ContinueRow } = await import("./ContinueRow");

afterEach(cleanup);

type Work = ProjectToday["recentWork"][number];
const draw = (work: Partial<Work>) =>
  render(
    <FormatProvider prefs={DEFAULT_FORMAT_PREFS} zone="UTC" renderedAt={0}>
      <ContinueRow
        projectId={5}
        work={{
          kind: "track",
          id: 7,
          title: "Low Tide",
          collection: null,
          artwork: null,
          status: null,
          workedAt: "2026-06-08T12:00:00.000Z",
          lastSave: null,
          hasPlayableAudio: true,
          ...work,
        }}
      />
    </FormatProvider>
  );
const href = (name: RegExp | string) =>
  screen.getByRole("link", { name }).getAttribute("href");

describe("ContinueRow", () => {
  it("opens the set that was saved last from its saved time", () => {
    draw({
      collection: "Longshore",
      lastSave: {
        sessionId: 31,
        sessionName: "Low Tide v3",
        savedAt: "2026-06-08T12:00:00.000Z",
      },
    });
    expect(screen.getByText("Longshore")).toBeTruthy();
    expect(href("Low Tide")).toBe("/project/5/track/7");
    expect(href(/^saved /)).toBe("/project/5/session/31");
  });

  it("names a version newer than the last save, and opens the track", () => {
    draw({
      lastSave: {
        sessionId: 31,
        sessionName: "Low Tide v3",
        savedAt: "2026-06-01T12:00:00.000Z",
      },
    });
    expect(href(/^new version /)).toBe("/project/5/track/7");
  });

  it("opens a set that is on no track yet", () => {
    draw({ kind: "session", id: 40, title: "Loose idea" });
    expect(href("Loose idea")).toBe("/project/5/session/40");
    expect(screen.getByText("Set, not on a track yet")).toBeTruthy();
  });
});
