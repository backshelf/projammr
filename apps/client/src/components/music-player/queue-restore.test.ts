import { afterEach, describe, expect, it, mock } from "bun:test";
import { waitFor } from "@testing-library/react";
import { partial } from "@workspace/test/fixture";
import { stubGlobal, unstubAllGlobals } from "@workspace/test/globals";
import type { Asset, PlayableTrackAudio } from "@workspace/api/api";
import { createAudioOutput } from "@/lib/dsp/audio-output";
import { createAudioEngine, silentEngine } from "./player-engine";
import { DEFAULT_PLAYER_INITIAL } from "./player-initial";
import type { StoredQueueEntry } from "./player-storage";
import { resolveStoredQueue, type QueueReads } from "./queue-restore";
import type { MusicPlayerTrack } from "./types";

mock.module("server-only", () => ({}));
const { createPlayerStore } = await import("./player-store");

afterEach(() => unstubAllGlobals());

const version = (trackId: number, id: number) =>
  partial<PlayableTrackAudio>({
    id,
    version: id,
    isPrimary: false,
    asset: partial<Asset>({
      id: 1000 + id,
      name: `v${id}.wav`,
      assetPath: `./v${id}.wav`,
    }),
    owner: null,
  });

/** Reads over a fixed catalogue: track 1 has versions 11 and 12, file 30 exists. */
function catalogue(): QueueReads & {
  trackAudios: ReturnType<typeof mock>;
} {
  const trackAudios = mock(async (trackId: number) =>
    trackId === 1 ? [version(1, 11), version(1, 12)] : []
  );
  return {
    trackAudios,
    asset: async (assetId) =>
      assetId === 30
        ? { id: 30, name: "memo.m4a", assetPath: "./memo.m4a", projectId: 4 }
        : null,
  };
}

describe("resolveStoredQueue", () => {
  it("fetches each entry afresh, a version from its track and a file as itself", async () => {
    const entries: StoredQueueEntry[] = [
      { kind: "version", trackId: 1, trackAudioId: 12 },
      { kind: "asset", ownerType: "session", ownerId: 3, assetId: 30 },
    ];

    const [track, file] = await resolveStoredQueue(entries, catalogue());

    expect(track).toMatchObject({
      ownerType: "track",
      ownerId: 1,
      asset: { id: 1012 },
      trackAudio: { id: 12 },
    });
    expect(file).toEqual({
      asset: { id: 30, name: "memo.m4a", assetPath: "./memo.m4a" },
      ownerType: "session",
      ownerId: 3,
      projectId: 4,
    });
  });

  it("resolves a deleted version, a deleted file and a failed read to null", async () => {
    const reads = catalogue();
    const entries: StoredQueueEntry[] = [
      { kind: "version", trackId: 1, trackAudioId: 99 },
      { kind: "asset", ownerType: "project", ownerId: 4, assetId: 31 },
      { kind: "version", trackId: 2, trackAudioId: 21 },
    ];

    expect(await resolveStoredQueue(entries, reads)).toEqual([
      null,
      null,
      null,
    ]);

    const failing: QueueReads = {
      trackAudios: () => Promise.reject(new Error("offline")),
      asset: () => Promise.reject(new Error("offline")),
    };
    expect(await resolveStoredQueue(entries, failing)).toEqual([
      null,
      null,
      null,
    ]);
  });

  it("reads a track's versions once however many of them are queued", async () => {
    const reads = catalogue();

    await resolveStoredQueue(
      [
        { kind: "version", trackId: 1, trackAudioId: 11 },
        { kind: "version", trackId: 1, trackAudioId: 12 },
      ],
      reads
    );

    expect(reads.trackAudios).toHaveBeenCalledTimes(1);
  });
});

describe("paused queue restore audio preloading", () => {
  it("defers audio buffering until Play is tapped, then loads and plays the restored track", async () => {
    const created: FakeAudio[] = [];
    class FakeAudio {
      preload = "";
      preservesPitch = false;
      volume = 1;
      muted = false;
      playbackRate = 1;
      currentTime = 0;
      duration = 0;
      paused = true;
      src = "";
      error: { message: string } | null = null;
      loadCount = 0;
      playCount = 0;
      private handlers = new Map<string, Set<() => void>>();

      constructor() {
        created.push(this);
      }
      addEventListener(type: string, handler: () => void) {
        const set = this.handlers.get(type) ?? new Set<() => void>();
        set.add(handler);
        this.handlers.set(type, set);
      }
      removeEventListener(type: string, handler: () => void) {
        this.handlers.get(type)?.delete(handler);
      }
      removeAttribute() {
        this.src = "";
      }
      load() {
        this.loadCount += 1;
      }
      pause() {
        this.paused = true;
      }
      play() {
        this.playCount += 1;
        this.paused = false;
        this.handlers.get("play")?.forEach((handler) => handler());
        return Promise.resolve();
      }
    }
    stubGlobal("Audio", FakeAudio);

    const restoredTrack: MusicPlayerTrack = {
      asset: { id: 1012, name: "v12.wav", assetPath: "./v12.wav" },
      ownerType: "track",
      ownerId: 1,
      trackAudio: version(1, 12),
    };
    const stored = new Map<string, string>([
      [
        "music_player_queue",
        JSON.stringify({
          entries: [{ kind: "version", trackId: 1, trackAudioId: 12 }],
          pos: 0,
        }),
      ],
    ]);

    const store = createPlayerStore({
      persist: {
        getItem: (key) => stored.get(key) ?? null,
        setItem: (key, value) => {
          stored.set(key, value);
        },
        removeItem: (key) => {
          stored.delete(key);
        },
      },
      initial: {
        ...DEFAULT_PLAYER_INITIAL,
        policy: {
          ...DEFAULT_PLAYER_INITIAL.policy,
          playback: {
            ...DEFAULT_PLAYER_INITIAL.policy.playback,
            persistQueue: true,
          },
        },
      },
      resolveQueue: async () => [restoredTrack],
      createEngine: (events) => ({
        ...createAudioEngine(events, createAudioOutput()),
        lab: silentEngine.lab,
      }),
    });

    const playbackEl = created[0]!;
    expect(playbackEl.preload).toBe("metadata");

    store.restoreQueue();
    await waitFor(() =>
      expect(store.getSnapshot().current).toBe(restoredTrack)
    );

    expect(playbackEl.preload).toBe("none");
    expect(playbackEl.src).toBe("/media/v12.wav");
    expect(playbackEl.loadCount).toBe(0);
    expect(playbackEl.playCount).toBe(0);
    expect(playbackEl.paused).toBe(true);

    store.actions.play();
    expect(playbackEl.preload).toBe("metadata");
    expect(playbackEl.loadCount).toBe(1);
    expect(playbackEl.playCount).toBe(1);
    expect(playbackEl.paused).toBe(false);

    store.destroy();
  });
});
