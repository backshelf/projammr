import { describe, expect, it } from "bun:test";
import { parseRoute } from "@/lib/route-parser";
import { NOTES_HREF } from "@/lib/utils";
import { DEFAULT_SHELL, type DockTabId } from "@/lib/policies/shell";
import { dockTabs, TABS, type TabContext } from "./tabs";

const ctxAt = (
  path: string,
  overrides: Partial<TabContext> = {}
): TabContext => ({
  projectId: 7,
  route: parseRoute(path.split("/").filter(Boolean)),
  pathname: `/project/7/${path}`,
  ...overrides,
});

const activeTabs = (ctx: TabContext) =>
  TABS.filter((tab) => tab.isActive(ctx)).map((tab) => tab.id);

describe("TABS", () => {
  it("lights exactly one tab for each covered route and none for uncovered or unknown routes", () => {
    const cases: [string, DockTabId[]][] = [
      ["feedback", ["home"]],
      ["collection/all", ["collections"]],
      ["collection/3", ["collections"]],
      ["collection/3/track/9", ["collections"]],
      ["collection/3/track/9/session/7", ["collections"]],
      ["track/all", ["tracks"]],
      ["track/12", ["tracks"]],
      ["track/new", ["tracks"]],
      ["session/all", ["studio"]],
      ["session/7", ["studio"]],
      ["plugins", ["studio"]],
      ["samples", ["studio"]],
      ["repos", ["studio"]],
      ["trash", ["studio"]],
      ["repo/1", ["studio"]],
      ["nonsense", []],
    ];

    for (const [path, expected] of cases) {
      expect(activeTabs(ctxAt(path))).toEqual(expected);
    }

    expect(
      activeTabs({
        projectId: 7,
        route: { kind: "project" },
        pathname: "/project/7",
      })
    ).toEqual(["home"]);

    expect(
      activeTabs({ projectId: 7, route: null, pathname: "/notes/12" })
    ).toEqual(["notes"]);
  });

  it("resolves project-scoped tab hrefs only inside a project, while Notes always resolves", () => {
    const hrefsFor = (ctx: TabContext) =>
      TABS.map((tab) => (tab.kind === "link" ? tab.href(ctx) : null));

    expect(hrefsFor(ctxAt("collection/all"))).toEqual([
      "/project/7",
      "/project/7/collection/all",
      "/project/7/track/all",
      NOTES_HREF,
      null,
      "/project/7/session/all",
    ]);

    expect(
      hrefsFor({ projectId: null, route: null, pathname: "/notes" })
    ).toEqual([null, null, null, NOTES_HREF, null, null]);
  });

  it("gates collection and track long-press shortcuts to editors", () => {
    const viewerCtx = ctxAt("collection/all", { canEdit: false });
    const editorCtx = ctxAt("collection/all", { canEdit: true });
    const collections = TABS.find((t) => t.id === "collections")!;
    const tracks = TABS.find((t) => t.id === "tracks")!;
    if (collections.kind !== "link" || tracks.kind !== "link") {
      throw new Error("expected link tabs");
    }

    expect(collections.longPressHref?.(viewerCtx)).toBeNull();
    expect(tracks.longPressHref?.(viewerCtx)).toBeNull();
    expect(collections.longPressHref?.(editorCtx)).toBe(
      "/project/7/collection/new"
    );
    expect(tracks.longPressHref?.(editorCtx)).toBe("/project/7/track/new");
  });
});

describe("dockTabs", () => {
  const ids = (list: readonly DockTabId[]) =>
    dockTabs(list).map((tab) => tab.id);

  it("returns the default song-first tabs with opt-in studio omitted", () => {
    expect(ids(DEFAULT_SHELL.dockTabs)).toEqual([
      "home",
      "collections",
      "tracks",
      "notes",
      "search",
    ]);
  });

  it("respects custom ordering, deduplicates, drops unknown ids, and allows 0–1 tabs", () => {
    expect(ids(["search", "tracks"])).toEqual(["search", "tracks"]);
    expect(ids(["notes", "notes", "tracks"])).toEqual(["notes", "tracks"]);
    expect(ids(["tracks", "mixer" as DockTabId])).toEqual(["tracks"]);
    expect(ids(["notes"])).toEqual(["notes"]);
    expect(ids([])).toEqual([]);
  });
});
