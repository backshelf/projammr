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

const { defaultViewTarget } = await import("./index");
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
