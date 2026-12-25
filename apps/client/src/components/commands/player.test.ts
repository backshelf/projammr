import type {
  ActionContext,
  CommandContext,
} from "@/components/commands/types";
import { describe, expect, it, mock } from "bun:test";

const trackToPlayable = mock();
mock.module("@/components/music-player/play-track", () => ({
  trackToPlayable,
}));

const { PLAYER_COMMANDS } = await import("@/components/commands/player");

const TRACK = { id: 1 } as unknown as NonNullable<
  ActionContext["currentTrack"]
>;

function makeContext(overrides: Record<string, unknown> = {}): CommandContext {
  return {
    player: {
      getSnapshot: () => ({
        current: TRACK,
        duration: 200,
        prefs: { volume: 0.5 },
        lab: { settings: { speed: 1 } },
      }),
    },
    playerActions: {},
    currentTrack: TRACK,
    duration: 200,
    nowPlaying: {},
    ...overrides,
    count: 1,
    surface: undefined,
  } as unknown as CommandContext;
}

const command = (id: string) => PLAYER_COMMANDS.find((c) => c.id === id)!;

describe("play-pause command", () => {
  const ITEMS = [{ id: "a" }];
  const onTrackPage = { route: { kind: "track", trackId: 9 } };
  const nothingLoaded = (overrides: Record<string, unknown> = {}) =>
    makeContext({
      player: { getSnapshot: () => ({ current: null }) },
      ...overrides,
    });

  it("toggles playback when something is loaded", async () => {
    trackToPlayable.mockReset();
    const togglePlay = mock();
    const playNow = mock();
    await command("play-pause").run(
      makeContext({ ...onTrackPage, playerActions: { togglePlay, playNow } })
    );
    expect(togglePlay).toHaveBeenCalledTimes(1);
    expect(playNow).not.toHaveBeenCalled();
    expect(trackToPlayable).not.toHaveBeenCalled();
  });

  it("plays the route track when nothing is loaded on a track page, and no-ops off a track page", async () => {
    trackToPlayable.mockReset();
    trackToPlayable.mockResolvedValue(ITEMS);
    const togglePlay = mock();
    const playNow = mock();
    const playback = { seekStep: 5 };

    await command("play-pause").run(
      nothingLoaded({
        ...onTrackPage,
        playback,
        playerActions: { togglePlay, playNow },
      })
    );
    expect(trackToPlayable).toHaveBeenCalledWith(9, playback);
    expect(playNow).toHaveBeenCalledWith(ITEMS);
    expect(togglePlay).not.toHaveBeenCalled();

    trackToPlayable.mockReset();
    playNow.mockClear();
    await command("play-pause").run(
      nothingLoaded({
        route: { kind: "track-all" },
        playerActions: { togglePlay, playNow },
      })
    );
    expect(trackToPlayable).not.toHaveBeenCalled();
    expect(playNow).not.toHaveBeenCalled();
    expect(togglePlay).not.toHaveBeenCalled();
  });
});

describe("volume and speed commands", () => {
  it("steps volume and speed by 0.05 and gates both on a loaded track", () => {
    const setVolume = mock();
    const setSpeed = mock();
    const setLabBypass = mock();
    const loaded = makeContext({
      playerActions: { setVolume, setSpeed, setLabBypass },
    });
    const empty = makeContext({ currentTrack: null });

    command("volume-down").run(loaded);
    command("volume-up").run(loaded);
    expect(setVolume.mock.calls).toEqual([[0.45], [0.55]]);

    command("speed-down").run(loaded);
    command("speed-up").run(loaded);
    expect(setSpeed.mock.calls).toEqual([[0.95], [1.05]]);

    // A Lab that is off plays at 1×, so a step starts there and turns it on.
    setLabBypass.mockClear();
    command("speed-up").run(
      makeContext({
        player: {
          getSnapshot: () => ({
            lab: { settings: { speed: 0.5 }, bypass: true },
          }),
        },
        playerActions: { setSpeed, setLabBypass },
      })
    );
    expect(setSpeed).toHaveBeenLastCalledWith(1.05);
    expect(setLabBypass).toHaveBeenCalledWith(false);

    for (const id of ["volume-down", "volume-up", "speed-down", "speed-up"]) {
      expect(command(id).when!(empty)).toBe(false);
    }
  });
});

describe("toggle-now-playing command", () => {
  it("opens on the player view when closed, closes when open, and requires a loaded track", () => {
    expect(
      command("toggle-now-playing").when!(makeContext({ currentTrack: null }))
    ).toBe(false);

    const setOpen = mock();
    const setView = mock();
    command("toggle-now-playing").run(
      makeContext({ nowPlaying: { open: false, setOpen, setView } })
    );
    expect(setView).toHaveBeenCalledWith("player");
    expect(setOpen).toHaveBeenCalledWith(true);

    setOpen.mockClear();
    setView.mockClear();
    command("toggle-now-playing").run(
      makeContext({ nowPlaying: { open: true, setOpen, setView } })
    );
    expect(setOpen).toHaveBeenCalledWith(false);
    expect(setView).not.toHaveBeenCalled();
  });
});

describe("seek-to-tenth commands", () => {
  const tenths = PLAYER_COMMANDS.filter((c) => c.id.startsWith("seek-to-"));

  it("yields every digit command to count prefixes and hides them from the palette", () => {
    expect(tenths.map((c) => c.keys)).toEqual(
      Array.from({ length: 10 }, (_, i) => [`${i}`])
    );
    expect(tenths.every((c) => c.yieldsToCount === true)).toBe(true);
    expect(tenths.every((c) => c.palette?.hidden === true)).toBe(true);
  });

  it("seeks to the corresponding tenth of duration and gates on loaded track with known duration", () => {
    const seek = mock();
    const ctx = makeContext({ playerActions: { seek } });
    command("seek-to-0").run(ctx);
    command("seek-to-3").run(ctx);
    command("seek-to-9").run(ctx);
    expect(seek.mock.calls).toEqual([[0], [60], [180]]);

    const cmd = command("seek-to-5");
    expect(cmd.when!(makeContext({ currentTrack: null }))).toBe(false);
    expect(cmd.when!(makeContext({ duration: 0 }))).toBe(false);
    expect(cmd.when!(ctx)).toBe(true);
  });
});
