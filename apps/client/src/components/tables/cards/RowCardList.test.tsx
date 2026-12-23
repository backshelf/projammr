import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, describe, expect, it, mock } from "bun:test";
import type { ComponentProps } from "react";

mock.module("@/components/navigation/AppLink", () => ({
  AppLink: ({ href, ...props }: ComponentProps<"a">) => (
    <a href={href} {...props} />
  ),
}));
mock.module("@/components/music-player/use-playback", () => ({
  usePlayback: () => ({
    isLoaded: false,
    showPause: false,
    loading: false,
    toggle: mock(async () => {}),
    playInContext: mock(async () => {}),
    queueNext: mock(async () => {}),
    queueLast: mock(async () => {}),
  }),
}));

const { RowCardList } = await import("./RowCardList");

afterEach(cleanup);

const ROWS = [
  {
    id: 1,
    trackNumber: 1,
    href: "/project/1/track/1",
    title: "First Track",
    fields: [],
    rowIndex: 0,
  },
  {
    id: 2,
    trackNumber: 2,
    href: "/project/1/track/2",
    title: "Second Track",
    fields: [],
    rowIndex: 1,
  },
];

describe("RowCardList reorder dynamic split", () => {
  it("renders read-only cards initially and loads sortable drag handles only when Reorder is toggled on", async () => {
    const onMove = mock(async () => true);

    render(
      <RowCardList
        sections={[{ key: "__all__", count: ROWS.length, rows: ROWS }]}
        entityLabel="track"
        grouped={false}
        loaded={{ state: "idle", hasMore: false, count: ROWS.length }}
        loadMore={async () => {}}
        retryLoad={async () => {}}
        reorder={{ onMove }}
        scrollToIndex={{ current: null }}
      />
    );

    expect(screen.getByText("First Track")).toBeTruthy();
    expect(screen.getByText("Second Track")).toBeTruthy();
    expect(
      screen.queryByRole("button", { name: /Drag to reorder/i })
    ).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Reorder" }));

    await waitFor(() => {
      expect(
        screen.getAllByRole("button", { name: /Drag to reorder/i })
      ).toHaveLength(2);
    });

    fireEvent.click(screen.getByRole("button", { name: "Done" }));

    await waitFor(() => {
      expect(
        screen.queryByRole("button", { name: /Drag to reorder/i })
      ).toBeNull();
    });
    expect(screen.getByRole("button", { name: "Reorder" })).toBeTruthy();
  });
});
