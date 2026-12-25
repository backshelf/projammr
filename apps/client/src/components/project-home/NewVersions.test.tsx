import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { FormatProvider } from "@workspace/ui/components/format-provider";
import { DEFAULT_FORMAT_PREFS } from "@workspace/ui/lib/formatters";
import { afterEach, describe, expect, it, mock } from "bun:test";
import type { ReactNode } from "react";
import type { MusicPlayerTrack } from "@/components/music-player/types";
import type { TodayRender } from "./playable";

const clientApi = await import("@/lib/client-api");
const getNewVersions = mock<typeof clientApi.clientGetNewVersions>();
mock.module("@/lib/client-api", () => ({
  ...clientApi,
  clientGetNewVersions: getNewVersions,
}));
mock.module("@/components/entity-menu/EntityContextMenu", () => ({
  EntityContextMenu: ({ children }: { children: ReactNode }) => children,
}));
mock.module("@/components/music-player/PlayAffordance", () => ({
  PlayAffordance: () => null,
}));
const playLists: MusicPlayerTrack[][] = [];
mock.module("@/components/music-player/PlayList", () => ({
  FixedPlayList: ({
    items,
    children,
  }: {
    items: MusicPlayerTrack[];
    children: ReactNode;
  }) => {
    playLists.push(items);
    return children;
  },
}));
const { NewVersions } = await import("./NewVersions");

afterEach(cleanup);

const row = (
  trackId: number,
  title: string,
  addedBy: { id: string; name: string } | null = { id: "me", name: "Ellis" }
) =>
  ({
    id: trackId * 10,
    trackId,
    version: 4,
    versions: [4, 3],
    createdAt: "2026-06-08T12:00:00.000Z",
    addedBy,
    owner: { title, artwork: null },
    asset: { id: trackId, name: "a.wav" },
  }) as unknown as TodayRender;

const list = (rows: TodayRender[], total: number) => (
  <FormatProvider prefs={DEFAULT_FORMAT_PREFS} zone="UTC" renderedAt={0}>
    <NewVersions
      rows={rows}
      total={total}
      since="2026-06-01T00:00:00.000Z"
      projectId={5}
      viewerId="me"
    />
  </FormatProvider>
);
const titles = () =>
  screen.getAllByRole("link").map((link) => link.textContent);

describe("NewVersions", () => {
  it("names who added a version, unless it was the reader", () => {
    render(
      list([row(1, "Mine"), row(2, "Theirs", { id: "p", name: "Priya" })], 2)
    );
    expect(screen.getAllByText(/v3–v4/)).toHaveLength(2);
    expect(screen.getAllByText(/ by /)).toHaveLength(1);
    expect(screen.getByText(/v3–v4 · by Priya/)).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("loads every other track on Show all, and moves focus to the first of them", async () => {
    const { rerender } = render(list([row(1, "A")], 3));
    getNewVersions.mockResolvedValueOnce([
      row(1, "A"),
      row(2, "B"),
      row(3, "C"),
    ]);
    fireEvent.click(screen.getByRole("button", { name: "Show all 3" }));
    await waitFor(() => expect(titles()).toEqual(["A", "B", "C"]));
    expect(getNewVersions).toHaveBeenCalledWith(5, "2026-06-01T00:00:00.000Z");
    await waitFor(() => expect(document.activeElement?.textContent).toBe("B"));
    expect(screen.queryByRole("button")).toBeNull();

    // A version that lands afterwards comes first and is not listed twice.
    rerender(list([row(2, "B"), row(1, "A")], 3));
    expect(titles()).toEqual(["B", "A", "C"]);

    // Play on one carries on down the list as it is shown.
    expect(playLists.at(-1)?.map((item) => item.ownerId)).toEqual([2, 1, 3]);
  });

  it("keeps the button when the rest cannot be loaded", async () => {
    render(list([row(1, "A")], 3));
    getNewVersions.mockResolvedValueOnce({ error: "no" });
    fireEvent.click(screen.getByRole("button", { name: "Show all 3" }));
    expect(
      await screen.findByRole("button", { name: "Show all 3" })
    ).toBeTruthy();
    expect(titles()).toEqual(["A"]);
  });
});
