import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, mock } from "bun:test";

const realProvider = await import("@/lib/settings/provider");
const { DEFAULT_SETTINGS } = await import("@/lib/settings/effective");
let settings: Record<string, unknown> = {};
const write = mock((patch: Record<string, unknown>) => {
  settings = { ...settings, ...patch };
  return Promise.resolve({});
});
mock.module("@/lib/settings/provider", () => ({
  ...realProvider,
  useSetting: (key: keyof typeof DEFAULT_SETTINGS) =>
    settings[key] ?? DEFAULT_SETTINGS[key],
  useUserSettingsWrite: () => write,
}));

const { useTableLocalState } = await import("./use-table-local-state");
const { useRememberedLayout } = await import("./use-remembered-layout");

afterEach(() => {
  cleanup();
  settings = {};
  write.mockClear();
});

const mount = (place: "track" | "collectionTracks", layout?: string) =>
  renderHook(() =>
    useRememberedLayout(useTableLocalState(layout), {
      kind: "track",
      projectId: 1,
      place,
    })
  );

describe("useRememberedLayout", () => {
  it("stores the layout the viewer leaves the table in, without its search or filters", () => {
    const { result, unmount } = mount("track");
    act(() => {
      result.current.setGlobalFilter("zzz");
      result.current.setColumnFilter("status", "3");
    });
    act(() => {
      result.current.setSorting([{ id: "title", desc: false }]);
      result.current.setColumnVisibility({ isrc: false });
    });
    unmount();
    expect(write).toHaveBeenCalledTimes(1);
    expect(settings["tables.lastLayouts"]).toEqual({
      "1": { track: "sort=title.asc&cols=-isrc" },
    });
  });

  it("does not take a layout it opened with, or a search, for a choice", () => {
    const { result, unmount } = mount("collectionTracks", "sort=bpm.desc");
    expect(result.current.state.sorting).toEqual([{ id: "bpm", desc: true }]);
    act(() => result.current.setGlobalFilter("zzz"));
    unmount();
    expect(write).not.toHaveBeenCalled();
  });

  it("forgets the layout on Reset view and goes back to the viewer's default", () => {
    settings = {
      "tables.trackSort": "bpm.desc",
      "tables.lastLayouts": { "1": { track: "sort=title.asc" } },
    };
    const { result, unmount } = mount("track", "sort=title.asc");
    act(() => result.current.resetView());
    unmount();
    expect(result.current.state.sorting).toEqual([{ id: "bpm", desc: true }]);
    expect(settings["tables.lastLayouts"]).toEqual({});
  });

  it("makes the list's layout the default, which a table inside a page does not offer", async () => {
    const { result } = mount("track", "sort=title.asc&cols=-isrc&group=status");
    await act(() => result.current.saveAsDefault!());
    expect(settings).toMatchObject({
      "tables.trackSort": "title.asc",
      "tables.trackColumns": { isrc: false },
      "tables.trackGrouping": "status",
    });
    expect(mount("collectionTracks").result.current.saveAsDefault).toBe(
      undefined
    );
  });
});
