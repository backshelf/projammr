import { afterEach, describe, expect, it, jest } from "bun:test";
import { DEFAULT_LAB } from "@/lib/dsp/lab-settings";
import { DEFAULT_PLAYER_INITIAL } from "./player-initial";
import * as Q from "./player-queue";
import {
  keptPosition,
  playerWriters,
  queueToStored,
  readStoredQueue,
  readStoredSettings,
  scopedStorage,
  type PlayerSettings,
  type StoredQueueEntry,
} from "./player-storage";
import type { MusicPlayerTrack } from "./types";

const defaultPrefs = DEFAULT_PLAYER_INITIAL.prefs;

const read = (
  storage: ReturnType<typeof memoryStorage>,
  initial: PlayerSettings = DEFAULT_PLAYER_INITIAL,
  rememberAuditions = true
) => readStoredSettings(storage, initial, { rememberAuditions });

function memoryStorage(entries: Record<string, unknown> = {}) {
  const data = new Map(
    Object.entries(entries).map(([key, value]) => [key, JSON.stringify(value)])
  );
  return {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
    read: (key: string) => {
      const raw = data.get(key);
      return raw === undefined ? undefined : JSON.parse(raw);
    },
  };
}

describe("readStoredSettings", () => {
  it("returns initial settings on empty storage without writing, and merges partial stored blobs over initial", () => {
    const empty = memoryStorage();
    expect(read(empty)).toEqual({ prefs: defaultPrefs, lab: DEFAULT_LAB });
    expect(empty.read("music_player_lab")).toBeUndefined();

    const initial: PlayerSettings = {
      prefs: { volume: 0.5, muted: true, repeat: "all", shuffle: true },
      lab: {
        ...DEFAULT_LAB,
        mode: "linked",
        rack: {
          ...DEFAULT_LAB.rack,
          comp: { ...DEFAULT_LAB.rack.comp, ratio: 8 },
        },
      },
    };
    expect(read(memoryStorage(), initial)).toEqual(initial);

    const storage = memoryStorage({
      music_player_prefs: { volume: 0.8, muted: false },
      music_player_lab: { speed: 1.2, rack: { comp: { on: true } } },
    });
    const { prefs, lab } = read(storage, initial);

    expect(prefs).toEqual({
      volume: 0.8,
      muted: false,
      repeat: "all",
      shuffle: true,
    });
    expect(lab.mode).toBe("linked");
    expect(lab.speed).toBe(1.2);
    expect(lab.rack.comp).toEqual({
      ...DEFAULT_LAB.rack.comp,
      ratio: 8,
      on: true,
    });
    expect(lab.rack.eq).toEqual(DEFAULT_LAB.rack.eq);
  });

  it("resets dangerous auditions on load, keeps safe ones when remembered, and drops all when rememberAuditions is false", () => {
    const storage = memoryStorage({
      music_player_lab: {
        ...DEFAULT_LAB,
        speed: 0.9,
        auditions: {
          ...DEFAULT_LAB.auditions,
          stereo: "mono",
          dim: true,
          device: "car",
          bands: ["low"],
          crossfeed: true,
        },
      },
    });

    const remembered = read(storage);
    expect(remembered.lab.speed).toBe(0.9);
    expect(remembered.lab.auditions).toEqual({
      ...DEFAULT_LAB.auditions,
      crossfeed: true,
    });

    const forgotten = read(storage, DEFAULT_PLAYER_INITIAL, false);
    expect(forgotten.lab.speed).toBe(0.9);
    expect(forgotten.lab.auditions).toEqual(DEFAULT_LAB.auditions);
  });

  it("validates and clamps stored rack.eq.bands and falls back when malformed", () => {
    const nonArray = memoryStorage({
      music_player_lab: {
        rack: { eq: { on: true, bands: "corrupt" } },
      },
    });
    expect(read(nonArray).lab.rack.eq.bands).toEqual(DEFAULT_LAB.rack.eq.bands);
    expect(read(nonArray).lab.rack.eq.on).toBe(true);

    const outOfRange = memoryStorage({
      music_player_lab: {
        rack: {
          eq: {
            on: true,
            bands: [
              { kind: "peaking", hz: 999999, gainDb: 80, q: -5 },
              { kind: "invalidFilter", hz: Number.NaN, gainDb: "bad", q: 1 },
              "not-an-object",
            ],
          },
        },
      },
    });
    const bands = read(outOfRange).lab.rack.eq.bands;
    expect(bands).toHaveLength(DEFAULT_LAB.rack.eq.bands.length);
    expect(bands[0]).toEqual({
      kind: "peaking",
      hz: 20000,
      gainDb: 18,
      q: 0.1,
    });
    expect(bands[1]!.kind).toBe(DEFAULT_LAB.rack.eq.bands[1]!.kind);
    expect(bands[1]!.hz).toBe(DEFAULT_LAB.rack.eq.bands[1]!.hz);
    expect(bands[2]).toEqual(DEFAULT_LAB.rack.eq.bands[2]);
  });
});

describe("queue persistence helpers", () => {
  const version = (id: number): MusicPlayerTrack => ({
    ownerType: "track",
    ownerId: 100 + id,
    asset: { id, name: `${id}.wav`, assetPath: `./${id}.wav` },
    trackAudio: { id: 200 + id, version: 1, isPrimary: true },
  });
  const file: MusicPlayerTrack = {
    ownerType: "project",
    ownerId: 5,
    projectId: 5,
    asset: { id: 9, name: "memo.m4a", assetPath: "./memo.m4a" },
  };

  it("queueToStored serializes play order including shuffle and returns null when empty", () => {
    expect(queueToStored(Q.empty)).toBeNull();

    const queue = Q.replace([version(1), file, version(2)], 1, false);
    expect(queueToStored(queue)).toEqual({
      entries: [
        { kind: "version", trackId: 101, trackAudioId: 201 },
        { kind: "asset", ownerType: "project", ownerId: 5, assetId: 9 },
        { kind: "version", trackId: 102, trackAudioId: 202 },
      ],
      pos: 1,
    });

    const shuffled = {
      ...Q.replace([version(1), version(2)], 0, false),
      order: [1, 0],
    };
    expect(
      queueToStored(shuffled)?.entries.map((entry) =>
        entry.kind === "version" ? entry.trackId : null
      )
    ).toEqual([102, 101]);
  });

  it("readStoredQueue round-trips valid entries, strips malformed ones while adjusting pos, and rejects corrupt blobs", () => {
    const entries: StoredQueueEntry[] = [
      { kind: "version", trackId: 1, trackAudioId: 11 },
      { kind: "asset", ownerType: "session", ownerId: 3, assetId: 30 },
    ];
    expect(
      readStoredQueue(
        memoryStorage({ music_player_queue: { entries, pos: 1 } })
      )
    ).toEqual({ entries, pos: 1 });

    const mixed = memoryStorage({
      music_player_queue: {
        entries: [
          { kind: "version", trackId: "1" },
          ...entries,
          { kind: "asset", ownerType: "planet", ownerId: 1, assetId: 2 },
        ],
        pos: 2,
      },
    });
    expect(readStoredQueue(mixed)).toEqual({ entries, pos: 1 });

    expect(readStoredQueue(memoryStorage())).toBeNull();
    expect(
      readStoredQueue(memoryStorage({ music_player_queue: { entries: [] } }))
    ).toBeNull();
    expect(
      readStoredQueue(memoryStorage({ music_player_queue: [1, 2] }))
    ).toBeNull();
  });

  it("keptPosition tracks the current entry, advances if dropped, and clamps at the tail", () => {
    expect(keptPosition(["a", null, "c"], 2)).toBe(1);
    expect(keptPosition(["a", null, "c"], 1)).toBe(1);
    expect(keptPosition(["a", "b", null], 2)).toBe(1);
  });
});

describe("scopedStorage", () => {
  it("keeps each person's state apart, and hands nobody what was kept before", () => {
    const data = new Map([
      ["music_player_queue", '{"entries":[],"pos":0}'],
      ["other", "stays"],
    ]);
    const storage = {
      getItem: (key: string) => data.get(key) ?? null,
      setItem: (key: string, value: string) => void data.set(key, value),
      removeItem: (key: string) => void data.delete(key),
    };

    const first = scopedStorage(storage, "u1")!;
    expect(first.getItem("music_player_queue")).toBeNull();
    first.setItem("music_player_queue", "mine");

    const second = scopedStorage(storage, "u2")!;
    expect(second.getItem("music_player_queue")).toBeNull();
    expect(scopedStorage(storage, "u1")!.getItem("music_player_queue")).toBe(
      "mine"
    );
    expect(data.get("other")).toBe("stays");
    expect(scopedStorage(null, "u1")).toBeNull();
  });
});

describe("playerWriters", () => {
  afterEach(() => jest.useRealTimers());

  it("cancel drops queued debounced writes and flush writes them immediately", () => {
    jest.useFakeTimers();
    const data = new Map<string, string>();
    const storage = {
      getItem: (key: string) => data.get(key) ?? null,
      setItem: (key: string, value: string) => void data.set(key, value),
      removeItem: (key: string) => void data.delete(key),
    };

    const writers = playerWriters(storage);
    writers.prefs({ ...defaultPrefs, volume: 0.4 });
    writers.lab({ ...DEFAULT_LAB, speed: 1.1 });
    writers.queue({ entries: [], pos: 0 });
    writers.cancel();

    jest.advanceTimersByTime(1000);
    expect(data.size).toBe(0);

    writers.prefs({ ...defaultPrefs, volume: 0.7 });
    writers.flush();
    expect(JSON.parse(data.get("music_player_prefs") ?? "null")).toMatchObject({
      volume: 0.7,
    });

    // Subsequent timer ticks do not rewrite after flush.
    data.clear();
    jest.advanceTimersByTime(1000);
    expect(data.size).toBe(0);
  });
});
