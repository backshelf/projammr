import { describe, expect, it, mock } from "bun:test";
import { partial } from "@workspace/test/fixture";
import { PALETTE_PREFIX_COMMANDS } from "@workspace/settings/groups/palette";
import type { ActionContext } from "@/components/commands/types";
import { defaultFormatters } from "@workspace/ui/lib/formatters";
import { DEFAULT_LAB, type LabSettings } from "@/lib/dsp/lab-settings";
import { HIGH, scaleLevel, SEEDED_SCALE } from "@/fields/priority-fixture";
import { DEFAULT_POLICIES } from "@/lib/policies/policies";
import { DEFAULT_SHELL } from "@/lib/policies/shell";
import { customField } from "@/fields/custom-field-fixture";
import type { PrefixRow } from "./action-context";
import type { SearchResult } from "@/components/command-palette/use-search";

mock.module("@/actions/labels", () => ({ getLabels: mock() }));
mock.module("@/actions/notes", () => ({ getMyNotes: mock() }));
mock.module("@/actions/statuses", () => ({ getStatuses: mock() }));
const getPriorityLevels = mock();
mock.module("@/actions/priorities", () => ({ getPriorityLevels }));
const getCustomFields = mock();
mock.module("@/actions/custom-fields", () => ({ getCustomFields }));
// Keep every export from `@/actions/tracks` present because `bun test` shares
// a module registry across files that mock the same module.
mock.module("@/actions/tracks", () => ({
  getTracksForCollection: mock(),
  getTracksPageForProject: mock(),
  getTrack: mock(),
  createTrack: mock(),
  updateTrackNumber: mock(),
  getTrackSummaries: mock(),
  getTrackLabels: mock(),
}));
const patchField = mock();
mock.module("@/actions/patch-field", () => ({ patchField }));
const setEntityLabels = mock();
const linkTracksToCollection = mock();
mock.module("@/entities/mutations", () => ({
  setEntityLabels,
  linkTracksToCollection,
}));
const toastError = mock();
mock.module("sonner", () => ({ toast: { error: toastError } }));

const { matchActions, PREFIX_COMMANDS, labAuditionOn, resultHref } =
  await import("./action-context");
const { INSTALL_COMMAND_ID, PALETTE_COMMANDS } =
  await import("@/components/commands/palette");
const { getTrackLabels } = await import("@/actions/tracks");

const CURRENT_TRACK = { asset: { id: 1 } } as ActionContext["currentTrack"];
const UNDO_WINDOW_MS = 9000;

function makeContext(overrides: Partial<ActionContext> = {}): ActionContext {
  return {
    router: {} as ActionContext["router"],
    pathname: "/project/1",
    projectId: null,
    route: { kind: "not-found" },
    theme: "light",
    resolvedTheme: "light",
    setTheme: () => {},
    player: {
      getSnapshot: () => ({
        lab: {
          settings: DEFAULT_LAB,
          targetLufs: DEFAULT_POLICIES.lab.normaliseTargetLufs,
        },
      }),
    } as unknown as ActionContext["player"],
    playerActions: {} as ActionContext["playerActions"],
    currentTrack: null,
    duration: 0,
    coarsePointer: false,
    setShortcutsOpen: () => {},
    setInstallOpen: () => {},
    palette: {} as ActionContext["palette"],
    nowPlaying: {} as ActionContext["nowPlaying"],
    openLab: () => {},
    canEdit: false,
    routeTrack: null,
    undoWindowMs: UNDO_WINDOW_MS,
    resultCap: DEFAULT_SHELL.paletteResultCap,
    formatters: defaultFormatters(),
    playback: DEFAULT_POLICIES.playback,
    toggleSidebar: () => {},
    ...overrides,
  };
}

const localRow = (id: string): PrefixRow => ({ kind: "local", id, title: id });
const titles = (rows: PrefixRow[]) =>
  rows.map((row) => (row.kind === "local" ? row.title : row.kind));

function availableIds<
  T extends { id: string; isAvailable?: (c: ActionContext) => boolean },
>(items: T[], ctx: ActionContext): string[] {
  return items
    .filter((item) => item.isAvailable?.(ctx) ?? true)
    .map((item) => item.id);
}

describe("PREFIX_COMMANDS vocabulary and availability", () => {
  it("matches the exact command ids accepted by palette alias settings", () => {
    expect(PREFIX_COMMANDS.map((each) => each.id).sort()).toEqual(
      [...PALETTE_PREFIX_COMMANDS].sort()
    );
  });

  it("hides project-scoped commands off-project and offers them inside a project, keeping note everywhere", () => {
    const offProject = availableIds(
      PREFIX_COMMANDS,
      makeContext({ projectId: null })
    );
    expect(offProject).toContain("note");
    for (const id of [
      "play",
      "queue",
      "playnext",
      "go",
      "filter",
      "new-track-titled",
      "new-session-named",
      "status",
      "priority",
      "label",
    ]) {
      expect(offProject).not.toContain(id);
    }

    const inProject = availableIds(
      PREFIX_COMMANDS,
      makeContext({ projectId: 7, route: { kind: "project" } })
    );
    for (const id of ["play", "queue", "playnext", "go", "filter", "note"]) {
      expect(inProject).toContain(id);
    }
  });

  it("gates pitch and lab on a loaded track regardless of project context", () => {
    const unloaded = availableIds(
      PREFIX_COMMANDS,
      makeContext({ projectId: 7, currentTrack: null })
    );
    expect(unloaded).not.toContain("pitch");
    expect(unloaded).not.toContain("lab");

    const loadedOffProject = availableIds(
      PREFIX_COMMANDS,
      makeContext({ projectId: null, currentTrack: CURRENT_TRACK })
    );
    expect(loadedOffProject).toContain("pitch");
    expect(loadedOffProject).toContain("lab");
  });

  it("hides write prefix commands from project viewers and preserves existing URL query params on filter", () => {
    const viewerOnTrack = availableIds(
      PREFIX_COMMANDS,
      makeContext({
        projectId: 7,
        route: { kind: "track", trackId: 42 },
        canEdit: false,
      })
    );
    for (const id of [
      "new-track-titled",
      "new-session-named",
      "status",
      "priority",
      "set-field",
      "label",
      "unlabel",
    ]) {
      expect(viewerOnTrack).not.toContain(id);
    }
    expect(viewerOnTrack).toContain("filter");

    const editorOnTrack = availableIds(
      PREFIX_COMMANDS,
      makeContext({
        projectId: 7,
        route: { kind: "track", trackId: 42 },
        canEdit: true,
      })
    );
    for (const id of [
      "new-track-titled",
      "new-session-named",
      "status",
      "priority",
      "set-field",
      "label",
      "unlabel",
    ]) {
      expect(editorOnTrack).toContain(id);
    }

    const push = mock();
    const happyDOM = (
      window as unknown as { happyDOM: { setURL(url: string): void } }
    ).happyDOM;
    const startUrl = window.location.href;
    try {
      happyDOM.setURL(
        "http://localhost/project/7/track/all?view=board&sort=title:asc&status=2"
      );
      const filter = PREFIX_COMMANDS.find((c) => c.id === "filter")!;
      filter.run(
        localRow("ambient"),
        makeContext({
          pathname: "/project/7/track/all",
          projectId: 7,
          route: { kind: "track-all" },
          router: { push } as unknown as ActionContext["router"],
        })
      );
      expect(push).toHaveBeenCalledWith(
        "/project/7/track/all?view=board&sort=title%3Aasc&status=2&q=ambient"
      );
    } finally {
      happyDOM.setURL(startUrl);
    }
  });
});

describe("pitch command", () => {
  const command = PREFIX_COMMANDS.find((c) => c.id === "pitch")!;

  it("accepts values within ±12 semitones, rejects out-of-range values, and applies setPitch", () => {
    expect(
      command.mode === "sync" ? command.resolve("3", makeContext()) : []
    ).toHaveLength(1);
    expect(
      command.mode === "sync" ? command.resolve("13", makeContext()) : []
    ).toHaveLength(0);

    const set: number[] = [];
    command.run(
      localRow("-2"),
      makeContext({
        playerActions: partial<ActionContext["playerActions"]>({
          setLabBypass: () => {},
          setPitch: (v: number) => void set.push(v),
        }),
      })
    );
    expect(set).toEqual([-2]);
  });
});

describe("lab command and labAuditionOn", () => {
  const command = PREFIX_COMMANDS.find((c) => c.id === "lab")!;
  const resolve = (
    remainder: string,
    settings: LabSettings,
    targetLufs = DEFAULT_POLICIES.lab.normaliseTargetLufs
  ) =>
    command.mode === "sync"
      ? command.resolve(
          remainder,
          makeContext({
            player: {
              getSnapshot: () => ({ lab: { settings, targetLufs } }),
            } as unknown as ActionContext["player"],
          })
        )
      : [];

  it("filters auditions by prefix and formats on/off and target LUFS labels", () => {
    expect(
      resolve("m", DEFAULT_LAB).map((r) => (r.kind === "local" ? r.id : null))
    ).toEqual(["mono", "mid"]);

    const [normalise] = resolve("normalise", DEFAULT_LAB, -20);
    expect(normalise?.kind === "local" && normalise.title).toBe(
      "Turn on −20 LUFS"
    );

    const [mono] = resolve("mono", DEFAULT_LAB);
    expect(mono?.kind === "local" && mono.title).toBe("Turn on Mono");

    const dimOn: LabSettings = {
      ...DEFAULT_LAB,
      auditions: { ...DEFAULT_LAB.auditions, dim: true },
    };
    const [dim] = resolve("dim", dimOn);
    expect(dim?.kind === "local" && dim.title).toBe("Turn off Dim");
  });

  it("toggles stereo and device auditions on and off", () => {
    let stereo = DEFAULT_LAB.auditions.stereo;
    command.run(
      localRow("mono"),
      makeContext({
        playerActions: {
          setLabBypass: () => {},
          setAudition: (patch: { stereo?: typeof stereo }) => {
            if (patch.stereo) stereo = patch.stereo;
          },
        } as unknown as ActionContext["playerActions"],
      })
    );
    expect(stereo).toBe("mono");

    let device: string | null = "phone";
    command.run(
      localRow("phone"),
      makeContext({
        player: {
          getSnapshot: () => ({
            lab: {
              settings: {
                ...DEFAULT_LAB,
                auditions: { ...DEFAULT_LAB.auditions, device: "phone" },
              },
            },
          }),
        } as unknown as ActionContext["player"],
        playerActions: {
          setLabBypass: () => {},
          setAudition: (patch: { device?: string | null }) => {
            if ("device" in patch) device = patch.device ?? null;
          },
        } as unknown as ActionContext["playerActions"],
      })
    );
    expect(device).toBeNull();
  });

  it("reads stereo, device, and boolean audition state from settings", () => {
    expect(
      labAuditionOn(
        {
          ...DEFAULT_LAB,
          auditions: {
            ...DEFAULT_LAB.auditions,
            stereo: "mono",
            device: "car",
          },
        },
        "mono"
      )
    ).toBe(true);
    expect(
      labAuditionOn(
        {
          ...DEFAULT_LAB,
          auditions: {
            ...DEFAULT_LAB.auditions,
            stereo: "mono",
            device: "car",
          },
        },
        "side"
      )
    ).toBe(false);
    expect(
      labAuditionOn(
        {
          ...DEFAULT_LAB,
          auditions: { ...DEFAULT_LAB.auditions, device: "car" },
        },
        "car"
      )
    ).toBe(true);
    expect(labAuditionOn(DEFAULT_LAB, "dim")).toBe(false);
  });
});

describe("resultHref", () => {
  const searchResult = (
    overrides: Partial<SearchResult> & Pick<SearchResult, "type" | "id">
  ): SearchResult => ({
    title: "x",
    subtitle: "x",
    projectId: 1,
    matchedField: "title",
    image: null,
    archived: false,
    score: 1,
    ...overrides,
  });

  it("routes all 9 search result kinds including repos, commits, plugins, samples, and timecoded comments", () => {
    expect(resultHref(searchResult({ type: "track", id: 3 }), 1)).toBe(
      "/project/1/track/3"
    );
    expect(resultHref(searchResult({ type: "collection", id: 4 }), 1)).toBe(
      "/project/1/collection/4"
    );
    expect(resultHref(searchResult({ type: "session", id: 5 }), 1)).toBe(
      "/project/1/session/5"
    );
    expect(
      resultHref(searchResult({ type: "session", id: 5, trackId: 3 }), 1)
    ).toBe("/project/1/track/3/session/5");
    expect(resultHref(searchResult({ type: "repo", id: 8 }), 1)).toBe(
      "/project/1/repo/8"
    );
    expect(
      resultHref(
        searchResult({
          type: "commit",
          id: 9,
          parentType: "session",
          parentId: 5,
          trackId: 3,
          saveId: 42,
          branch: "main",
          commitKind: "user",
        }),
        1
      )
    ).toBe("/project/1/track/3?studio=history&session=5&branch=main&to=42");
    expect(
      resultHref(
        searchResult({
          type: "commit",
          id: 10,
          parentType: "session",
          parentId: 5,
          saveId: 43,
        }),
        1
      )
    ).toBe("/project/1/session/5/history?to=43");
    expect(
      resultHref(
        searchResult({
          type: "plugin",
          id: 0,
          key: "Serum 2",
          title: "Serum 2",
        }),
        1
      )
    ).toBe("/project/1/plugins?device=Serum%202");
    expect(
      resultHref(
        searchResult({
          type: "sample",
          id: 0,
          key: "/Samples/kick.wav",
          title: "kick.wav",
        }),
        1
      )
    ).toBe("/project/1/samples?sample=%2FSamples%2Fkick.wav");
    expect(
      resultHref(
        searchResult({
          type: "comment",
          id: 77,
          parentType: "track",
          parentId: 3,
          audioVersion: 2,
          positionMs: 65000,
        }),
        1
      )
    ).toBe("/project/1/track/3?version=2&t=65&comment=77");
    expect(
      resultHref(
        searchResult({
          type: "comment",
          id: 78,
          parentType: "project",
          parentId: 1,
        }),
        1
      )
    ).toBe("/project/1?comment=78");
    // A comment on the song is not one on a version, whose panel it would open.
    expect(
      resultHref(
        searchResult({
          type: "comment",
          id: 80,
          parentType: "track",
          parentId: 3,
        }),
        1
      )
    ).toBe("/project/1/track/3?songComment=80");
    expect(
      resultHref(
        searchResult({
          type: "comment",
          id: 79,
          parentType: "session",
          parentId: 12,
        }),
        1
      )
    ).toBe("/project/1/session/12?setComment=79");
    expect(resultHref(searchResult({ type: "asset", id: 6 }), 1)).toBe(
      "/settings/project/1/assets"
    );
  });
});

describe("priority command", () => {
  const priorityCommand = PREFIX_COMMANDS.find((c) => c.id === "priority")!;
  const onTrack = (overrides: Partial<ActionContext> = {}) =>
    makeContext({
      projectId: 1,
      canEdit: true,
      route: { kind: "track", trackId: 5 },
      ...overrides,
    });
  const resolve = (remainder: string, ctx = onTrack()) => {
    if (priorityCommand.mode !== "async") throw new Error("expected async");
    return priorityCommand.resolve(
      remainder,
      ctx,
      new AbortController().signal
    );
  };

  it("is offered on a track page only and ranks exact matches ahead of earlier substring matches", async () => {
    expect(availableIds([priorityCommand], onTrack())).toEqual(["priority"]);
    expect(
      availableIds(
        [priorityCommand],
        makeContext({ projectId: 1, route: { kind: "project" } })
      )
    ).toEqual([]);

    getPriorityLevels.mockReset();
    getPriorityLevels.mockResolvedValue(SEEDED_SCALE);
    expect(titles(await resolve("m"))).toEqual(["Medium"]);
    expect(titles(await resolve(""))).toEqual([
      "None",
      "Low",
      "Medium",
      "High",
      "Urgent",
    ]);
    expect(getPriorityLevels).toHaveBeenCalledWith(1);

    getPriorityLevels.mockResolvedValue([
      scaleLevel(40, "Not high", 0),
      scaleLevel(41, "High", 1),
      scaleLevel(42, "Highest", 2),
    ]);
    expect(titles(await resolve("HIGH"))).toEqual([
      "High",
      "Not high",
      "Highest",
    ]);
  });

  it("respects resultCap and returns empty on API error", async () => {
    getPriorityLevels.mockReset();
    getPriorityLevels.mockResolvedValue(SEEDED_SCALE);
    expect(titles(await resolve("", onTrack({ resultCap: 2 })))).toEqual([
      "None",
      "Low",
    ]);

    getPriorityLevels.mockResolvedValue({ error: "Nope", status: 500 });
    expect(await resolve("high")).toEqual([]);
  });

  it("writes the chosen priority id and toasts a failed write", async () => {
    patchField.mockReset();
    toastError.mockReset();
    patchField.mockResolvedValue({ id: 5 });

    await priorityCommand.run(localRow(String(HIGH.id)), onTrack());
    expect(patchField).toHaveBeenCalledWith("track", 5, "priorityId", HIGH.id);

    patchField.mockResolvedValue({
      error: "You need edit access",
      status: 403,
    });
    await priorityCommand.run(localRow(String(HIGH.id)), onTrack());
    expect(toastError).toHaveBeenCalledWith("You need edit access");
  });
});

describe("status, label and unlabel run()", () => {
  const statusCommand = PREFIX_COMMANDS.find((c) => c.id === "status")!;
  const labelCommand = PREFIX_COMMANDS.find((c) => c.id === "label")!;
  const unlabelCommand = PREFIX_COMMANDS.find((c) => c.id === "unlabel")!;

  function trackContext() {
    const router = { refresh: mock(), push: mock() };
    return makeContext({
      projectId: 1,
      route: { kind: "track", trackId: 5 },
      router: router as unknown as ActionContext["router"],
    }) as ActionContext & { router: { refresh: ReturnType<typeof mock> } };
  }

  it("toasts failed status, label add, and label removal without refreshing", async () => {
    patchField.mockReset();
    toastError.mockReset();
    patchField.mockResolvedValue({
      error: "You need edit access",
      status: 403,
    });
    const statusCtx = trackContext();
    await statusCommand.run(localRow("9"), statusCtx);
    expect(toastError).toHaveBeenCalledWith("You need edit access");
    expect(statusCtx.router.refresh).not.toHaveBeenCalled();

    setEntityLabels.mockReset();
    toastError.mockReset();
    (getTrackLabels as ReturnType<typeof mock>).mockResolvedValue([]);
    setEntityLabels.mockReturnValue({
      run: () =>
        Promise.resolve({ error: "Failed to set labels", status: 500 }),
      invalidates: ["route"],
    });
    const addCtx = trackContext();
    await labelCommand.run(
      { kind: "local", id: "existing:3", title: "x" },
      addCtx
    );
    expect(toastError).toHaveBeenCalledWith("Failed to set labels");
    expect(addCtx.router.refresh).not.toHaveBeenCalled();

    toastError.mockReset();
    (getTrackLabels as ReturnType<typeof mock>).mockResolvedValue([
      { id: 3, name: "x" },
    ]);
    const removeCtx = trackContext();
    await unlabelCommand.run(localRow("3"), removeCtx);
    expect(toastError).toHaveBeenCalledWith("Failed to set labels");
    expect(removeCtx.router.refresh).not.toHaveBeenCalled();
  });

  it("refreshes the route once on a successful label change", async () => {
    setEntityLabels.mockReset();
    toastError.mockReset();
    (getTrackLabels as ReturnType<typeof mock>).mockResolvedValue([]);
    setEntityLabels.mockReturnValue({
      run: () => Promise.resolve([{ id: 3, name: "x" }]),
      invalidates: ["route"],
    });
    const ctx = trackContext();

    await labelCommand.run(
      { kind: "local", id: "existing:3", title: "x" },
      ctx
    );

    expect(toastError).not.toHaveBeenCalled();
    expect(ctx.router.refresh).toHaveBeenCalledTimes(1);
  });
});

describe("set command", () => {
  const setCommand = PREFIX_COMMANDS.find((c) => c.id === "set-field")!;
  const onTrack = () =>
    makeContext({
      projectId: 1,
      canEdit: true,
      route: { kind: "track", trackId: 5 },
    });
  const onCollection = () =>
    makeContext({
      projectId: 1,
      canEdit: true,
      route: { kind: "collection", collectionId: 8 },
    });
  const FIELDS = [
    customField(1, "Mood", "select", [
      { id: "a1", label: "Dark" },
      { id: "b2", label: "Mellow" },
    ]),
    customField(2, "Energy", "number"),
    customField(4, "Cleared", "checkbox"),
    customField(9, "Title", "text"),
  ];
  const resolve = async (remainder: string, ctx = onTrack()) => {
    if (setCommand.mode !== "async") throw new Error("expected async");
    getCustomFields.mockReset();
    getCustomFields.mockResolvedValue(FIELDS);
    return setCommand.resolve(remainder, ctx, new AbortController().signal);
  };

  it("is offered only on track and collection pages and loads fields for that entity kind", async () => {
    expect(availableIds([setCommand], onTrack())).toEqual(["set-field"]);
    expect(availableIds([setCommand], onCollection())).toEqual(["set-field"]);
    expect(
      availableIds(
        [setCommand],
        makeContext({ projectId: 1, route: { kind: "project" } })
      )
    ).toEqual([]);

    await resolve("energy 7", onCollection());
    expect(getCustomFields).toHaveBeenCalledWith(1, "collection");
  });

  it("parses numbers, select options, and checkbox states according to field kind", async () => {
    expect(titles(await resolve("energy 7"))).toEqual(["Set Energy to 7"]);
    expect(await resolve("energy loud")).toEqual([]);
    expect(titles(await resolve("mood d"))).toEqual(["Set Mood to Dark"]);
    expect(titles(await resolve("mood"))).toEqual([
      "Set Mood to Dark",
      "Set Mood to Mellow",
    ]);
    expect(titles(await resolve("cleared"))).toEqual([
      "Set Cleared to Yes",
      "Set Cleared to No",
    ]);
  });

  it("prefers built-in title over a same-named custom field unless quoted", async () => {
    const [builtIn] = await resolve("title Neon Rain");
    expect(builtIn?.kind === "local" && JSON.parse(builtIn.id)).toEqual({
      key: "title",
      value: "Neon Rain",
    });

    const [custom] = await resolve('"Title" working title');
    expect(custom?.kind === "local" && JSON.parse(custom.id)).toEqual({
      key: "cf_9",
      value: "working title",
    });
  });

  it("writes the resolved field key and toasts a failed write", async () => {
    patchField.mockReset();
    toastError.mockReset();
    patchField.mockResolvedValue({ id: 5 });
    const [selectRow] = await resolve("mood mellow");
    await setCommand.run(selectRow!, onTrack());
    expect(patchField).toHaveBeenCalledWith("track", 5, "cf_1", "b2");

    patchField.mockResolvedValue({ error: "Energy must be a number" });
    const [numRow] = await resolve("energy 7");
    await setCommand.run(numRow!, onTrack());
    expect(toastError).toHaveBeenCalledWith("Energy must be a number");
  });
});

describe("theme command", () => {
  const command = PREFIX_COMMANDS.find((c) => c.id === "theme")!;

  it("matches themes by prefix and ignores unknown theme rows", () => {
    const rows =
      command.mode === "sync" ? command.resolve("s", makeContext()) : [];
    expect(rows.map((row) => row.kind === "local" && row.id)).toEqual([
      "system",
    ]);

    const set: string[] = [];
    const ctx = makeContext({ setTheme: (theme) => void set.push(theme) });
    command.run(localRow("dark"), ctx);
    command.run(localRow("sepia"), ctx);
    expect(set).toEqual(["dark"]);
  });
});

describe("matchActions", () => {
  it.each(["install", "home screen"])(
    "answers %s with how to install the app",
    (query) => {
      expect(matchActions(PALETTE_COMMANDS, query)[0]?.id).toBe(
        INSTALL_COMMAND_ID
      );
    }
  );
});
