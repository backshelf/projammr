import { describe, expect, it, mock } from "bun:test";
import type {
  ActionContext,
  CommandContext,
} from "@/components/commands/types";

const archiveTracks = mock();
const unarchiveTracks = mock();
mock.module("@/entities/track/archive", () => ({
  archiveTracks,
  unarchiveTracks,
}));
const toastActionResult = mock();
mock.module("@/lib/action-toast", () => ({ toastActionResult }));

const trackToPlayable = mock();
mock.module("@/components/music-player/play-track", () => ({
  trackToPlayable,
}));

const { TRACK_COMMANDS, playRouteTrack, routeTrackFrom } =
  await import("@/components/commands/tracks");

const UNDO_WINDOW_MS = 9000;

function makeContext(overrides: Partial<ActionContext> = {}): CommandContext {
  return {
    router: {} as ActionContext["router"],
    pathname: "/project/1",
    projectId: null,
    route: { kind: "not-found" },
    canEdit: false,
    routeTrack: null,
    undoWindowMs: UNDO_WINDOW_MS,
    playback: {} as ActionContext["playback"],
    playerActions: {} as ActionContext["playerActions"],
    ...overrides,
    count: 1,
    repeatLast: () => {},
    surface: undefined,
  } as unknown as CommandContext;
}

const archiveTrack = TRACK_COMMANDS.find((c) => c.id === "archive-track")!;
const unarchiveTrack = TRACK_COMMANDS.find((c) => c.id === "unarchive-track")!;

describe("routeTrackFrom", () => {
  const tracks = [
    { id: 5, title: "Low Tide", archived: true },
    { id: 6, title: "High Water", archived: false },
  ];

  it("returns null off a track page, the summary when known, and a live fallback otherwise", () => {
    expect(routeTrackFrom({ kind: "track-all" }, tracks)).toBeNull();
    expect(routeTrackFrom({ kind: "track", trackId: 5 }, tracks)).toEqual({
      id: 5,
      title: "Low Tide",
      archived: true,
    });
    expect(routeTrackFrom({ kind: "track", trackId: 9 }, tracks)).toEqual({
      id: 9,
      archived: false,
    });
  });
});

describe("archive and unarchive track commands", () => {
  const liveTrack = { id: 5, title: "Low Tide", archived: false };
  const archivedTrack = { ...liveTrack, archived: true };
  const onTrackPage = (routeTrack: typeof liveTrack, canEdit: boolean) =>
    makeContext({
      projectId: 7,
      route: { kind: "track", trackId: routeTrack.id },
      routeTrack,
      canEdit,
    });

  it("gates archive/unarchive by track state, edit permission, and route", () => {
    expect(archiveTrack.when!(onTrackPage(liveTrack, true))).toBe(true);
    expect(unarchiveTrack.when!(onTrackPage(liveTrack, true))).toBe(false);

    expect(unarchiveTrack.when!(onTrackPage(archivedTrack, true))).toBe(true);
    expect(archiveTrack.when!(onTrackPage(archivedTrack, true))).toBe(false);

    for (const track of [liveTrack, archivedTrack]) {
      expect(archiveTrack.when!(onTrackPage(track, false))).toBe(false);
      expect(unarchiveTrack.when!(onTrackPage(track, false))).toBe(false);
    }

    const offTrack = makeContext({
      projectId: 7,
      route: { kind: "track-all" },
      canEdit: true,
      routeTrack: null,
    });
    expect(archiveTrack.when!(offTrack)).toBe(false);
    expect(unarchiveTrack.when!(offTrack)).toBe(false);
  });

  it("archives and unarchives the route track by id and toasts with the undo window", async () => {
    archiveTracks.mockReset();
    unarchiveTracks.mockReset();
    toastActionResult.mockReset();

    const archiveResult = { ok: true, message: "Archived Low Tide" };
    archiveTracks.mockResolvedValue(archiveResult);
    const liveCtx = onTrackPage(liveTrack, true);
    await archiveTrack.run(liveCtx);
    expect(archiveTracks).toHaveBeenCalledWith({
      projectId: 7,
      selection: { ids: [5] },
      title: "Low Tide",
      router: liveCtx.router,
    });
    expect(toastActionResult).toHaveBeenCalledWith(
      archiveResult,
      UNDO_WINDOW_MS
    );

    const unarchiveResult = { ok: false, message: "You need edit access" };
    unarchiveTracks.mockResolvedValue(unarchiveResult);
    const archivedCtx = onTrackPage(archivedTrack, true);
    await unarchiveTrack.run(archivedCtx);
    expect(unarchiveTracks).toHaveBeenCalledWith({
      projectId: 7,
      selection: { ids: [5] },
      title: "Low Tide",
      router: archivedCtx.router,
    });
    expect(toastActionResult).toHaveBeenCalledWith(
      unarchiveResult,
      UNDO_WINDOW_MS
    );
    expect(archiveTrack.repeatable).toBeUndefined();
  });
});

describe("playRouteTrack", () => {
  it("plays the route track when playable audio exists", async () => {
    trackToPlayable.mockReset();
    const items = [{ id: "a" }];
    trackToPlayable.mockResolvedValue(items);
    const playNow = mock();
    const playback = {} as ActionContext["playback"];

    await playRouteTrack(
      makeContext({
        route: { kind: "track", trackId: 5 },
        playback,
        playerActions: { playNow } as unknown as ActionContext["playerActions"],
      })
    );

    expect(trackToPlayable).toHaveBeenCalledWith(5, playback);
    expect(playNow).toHaveBeenCalledWith(items);
  });

  it("no-ops when the track has no playable audio or off a track page", async () => {
    trackToPlayable.mockReset();
    trackToPlayable.mockResolvedValue([]);
    const playNow = mock();

    await playRouteTrack(
      makeContext({
        route: { kind: "track", trackId: 5 },
        playerActions: { playNow } as unknown as ActionContext["playerActions"],
      })
    );
    expect(playNow).not.toHaveBeenCalled();

    trackToPlayable.mockReset();
    await playRouteTrack(makeContext({ route: { kind: "track-all" } }));
    expect(trackToPlayable).not.toHaveBeenCalled();
  });
});
