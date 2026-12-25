import { beforeEach, describe, expect, it, mock } from "bun:test";

mock.module("server-only", () => ({}));

const getSavedViews =
  mock<
    (
      projectId: number,
      kind: string
    ) => Promise<Array<{ id: number; config: { query: string } }>>
  >();
mock.module("@/actions/saved-views", () => ({ getSavedViews }));

const { DEFAULT_EFFECTIVE_SETTINGS, effectiveSettings } =
  await import("@/lib/settings/effective");
let settings = DEFAULT_EFFECTIVE_SETTINGS;
mock.module("@/lib/settings/server", () => ({
  cachedEffectiveSettings: async () => settings,
}));

const { defaultViewTarget, linkedLayoutQuery } = await import("./index");
const { entityModule } = await import("@/entities");
const { ENTITY_LISTS } = await import("./lists");

const PROJECT_ID = 7;

beforeEach(() => {
  settings = DEFAULT_EFFECTIVE_SETTINGS;
  getSavedViews.mockReset();
  getSavedViews.mockResolvedValue([]);
});

describe("defaultViewTarget", () => {
  it("carries per-kind columns, sort, grouping, view, and peek into the target URL", async () => {
    settings = effectiveSettings(
      {
        "tables.trackColumns": { isrc: false, bpm: true },
        "tables.trackSort": "title.asc",
        "tables.trackGrouping": "status",
        "tables.trackView": "board",
      },
      "v1"
    );

    expect(
      await defaultViewTarget(
        "track",
        entityModule("track"),
        ENTITY_LISTS.track,
        PROJECT_ID,
        "live",
        "5"
      )
    ).toBe(
      `/project/${PROJECT_ID}/track/all?sort=title.asc&cols=-isrc%2Cbpm&group=status&view=board&peek=5`
    );

    // Sessions have no board setting, so they always land on list.
    expect(
      await defaultViewTarget(
        "session",
        entityModule("session"),
        ENTITY_LISTS.session,
        PROJECT_ID,
        "live"
      )
    ).toBe(`/project/${PROJECT_ID}/session/all?view=list`);
  });

  it("applies tables.archived on the live scope only, never on the archived route", async () => {
    settings = effectiveSettings({ "tables.archived": "include" }, "v1");

    expect(
      await defaultViewTarget(
        "track",
        entityModule("track"),
        ENTITY_LISTS.track,
        PROJECT_ID,
        "live"
      )
    ).toBe(`/project/${PROJECT_ID}/track/all?view=list&archived=include`);

    expect(
      await defaultViewTarget(
        "track",
        entityModule("track"),
        ENTITY_LISTS.track,
        PROJECT_ID,
        "archived"
      )
    ).toBe(`/project/${PROJECT_ID}/track/archived?view=list`);
  });

  it("returns to the layout the list was left in, ahead of the settings", async () => {
    settings = effectiveSettings(
      {
        "tables.trackSort": "title.asc",
        "tables.lastLayouts": {
          [String(PROJECT_ID)]: {
            track: "sort=bpm.desc&cols=-isrc&view=board",
          },
        },
      },
      "v1"
    );
    const target = (projectId: number, scope: "live" | "archived" = "live") =>
      defaultViewTarget(
        "track",
        entityModule("track"),
        ENTITY_LISTS.track,
        projectId,
        scope
      );

    expect(await target(PROJECT_ID)).toBe(
      `/project/${PROJECT_ID}/track/all?sort=bpm.desc&cols=-isrc&view=board`
    );
    expect(await target(PROJECT_ID, "archived")).toBe(
      `/project/${PROJECT_ID}/track/archived?sort=bpm.desc&cols=-isrc&view=list`
    );
    // Another project's list was never touched.
    expect(await target(8)).toBe(
      "/project/8/track/all?sort=title.asc&view=list"
    );
  });

  it("carries the layout along with a link that only filters", async () => {
    settings = effectiveSettings(
      {
        "tables.lastLayouts": {
          [String(PROJECT_ID)]: { track: "sort=bpm.desc&view=board" },
        },
      },
      "v1"
    );
    const linked = (searchParams: Record<string, string>) =>
      linkedLayoutQuery("track", ENTITY_LISTS.track, PROJECT_ID, searchParams);

    expect(await linked({ label: "3" })).toBe("label=3&sort=bpm.desc");
    expect(await linked({ label: "3", sort: "title.asc" })).toBeUndefined();
    expect(await linked({ label: "3", view: "list" })).toBeUndefined();
  });

  it("prefers the default saved view (forcing list view) and falls back to per-kind settings if deleted", async () => {
    settings = effectiveSettings(
      {
        "tables.defaultSavedView": { [String(PROJECT_ID)]: { track: 42 } },
        "tables.trackSort": "title.asc",
        "tables.trackView": "board",
      },
      "v1"
    );
    getSavedViews.mockResolvedValueOnce([
      { id: 42, config: { query: "status=3" } },
    ]);

    expect(
      await defaultViewTarget(
        "track",
        entityModule("track"),
        ENTITY_LISTS.track,
        PROJECT_ID,
        "live"
      )
    ).toBe(`/project/${PROJECT_ID}/track/all?status=3&view=list`);

    getSavedViews.mockResolvedValueOnce([]);
    expect(
      await defaultViewTarget(
        "track",
        entityModule("track"),
        ENTITY_LISTS.track,
        PROJECT_ID,
        "live"
      )
    ).toBe(`/project/${PROJECT_ID}/track/all?sort=title.asc&view=board`);
  });
});
