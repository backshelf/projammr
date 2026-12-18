import { describe, expect, it } from "bun:test";

import {
  AUDITION_SEEK_SECONDS,
  AUDITION_START,
  type PreviewAudio,
  RenderPreviewPlayer,
} from "./preview-player";

class FakeAudio implements PreviewAudio {
  src = "";
  currentTime = 0;
  duration = 0;
  paused = true;
  loads = 0;
  removedAttributes: string[] = [];
  private listeners = new Map<string, Set<() => void>>();

  async play(): Promise<void> {
    this.paused = false;
  }
  pause(): void {
    this.paused = true;
  }
  load(): void {
    this.loads += 1;
  }
  removeAttribute(name: string): void {
    this.removedAttributes.push(name);
  }
  addEventListener(type: string, listener: () => void): void {
    const set = this.listeners.get(type) ?? new Set();
    set.add(listener);
    this.listeners.set(type, set);
  }
  removeEventListener(type: string, listener: () => void): void {
    this.listeners.get(type)?.delete(listener);
  }
  emit(type: string): void {
    for (const listener of [...(this.listeners.get(type) ?? [])]) listener();
  }
  listenerCount(): number {
    return [...this.listeners.values()].reduce(
      (total, set) => total + set.size,
      0
    );
  }
}

const urlOf = (path: string): string => `asset://localhost/${path}`;

function playerWithAudio(): {
  player: RenderPreviewPlayer;
  audio: FakeAudio;
  unsubscribe: () => void;
  allowed: string[];
} {
  const audio = new FakeAudio();
  const allowed: string[] = [];
  const player = new RenderPreviewPlayer(
    async (path) => {
      allowed.push(path);
      return urlOf(path);
    },
    () => audio
  );
  const unsubscribe = player.subscribe(() => {});
  return { player, audio, unsubscribe, allowed };
}

describe("RenderPreviewPlayer", () => {
  it("reports playing optimistically, resolves URL, switches files, toggles pause/resume, and notifies subscribers", async () => {
    const { player, audio, allowed } = playerWithAudio();
    let notifications = 0;
    const unsub = player.subscribe(() => {
      notifications += 1;
    });

    const p1 = player.play("/music/first.wav");
    expect(player.getSnapshot().playing).toBe(true);
    await p1;
    expect(allowed).toEqual(["/music/first.wav"]);
    expect(audio.src).toBe(urlOf("/music/first.wav"));

    await player.toggle("/music/first.wav");
    expect(player.getSnapshot().playing).toBe(false);
    expect(audio.paused).toBe(true);

    await player.toggle("/music/first.wav");
    expect(player.getSnapshot().playing).toBe(true);

    audio.duration = 90;
    audio.emit("durationchange");
    audio.currentTime = 12;
    audio.emit("timeupdate");

    await player.play("/music/second.wav");
    expect(audio.src).toBe(urlOf("/music/second.wav"));
    expect(player.getSnapshot()).toEqual({
      filePath: "/music/second.wav",
      playing: true,
      currentTime: 0,
      duration: 0,
      error: null,
      errorFilePath: null,
    });
    expect(notifications).toBeGreaterThan(0);
    unsub();
  });

  it("drops stale URL resolutions outrun by a newer play or release", async () => {
    const audio = new FakeAudio();
    const resolvers = new Map<string, (url: string) => void>();
    const player = new RenderPreviewPlayer(
      (path) =>
        new Promise<string>((resolve) => {
          resolvers.set(path, resolve);
        }),
      () => audio
    );

    const first = player.play("/music/first.wav");
    const second = player.play("/music/second.wav");
    resolvers.get("/music/second.wav")?.(urlOf("/music/second.wav"));
    await second;
    resolvers.get("/music/first.wav")?.(urlOf("/music/first.wav"));
    await first;
    expect(audio.src).toBe(urlOf("/music/second.wav"));

    const third = player.play("/music/third.wav");
    player.release();
    resolvers.get("/music/third.wav")?.(urlOf("/music/third.wav"));
    await third;
    expect(player.getSnapshot().filePath).toBeNull();
  });

  it("honors pause during URL resolution and recovers cleanly after a source failure", async () => {
    const audio = new FakeAudio();
    let resolve: (url: string) => void = () => {};
    const pausedPlayer = new RenderPreviewPlayer(
      () =>
        new Promise<string>((done) => {
          resolve = done;
        }),
      () => audio
    );
    const started = pausedPlayer.play("/music/first.wav");
    pausedPlayer.pause();
    resolve(urlOf("/music/first.wav"));
    await started;
    expect(audio.paused).toBe(true);
    expect(pausedPlayer.getSnapshot().playing).toBe(false);

    const audio2 = new FakeAudio();
    let attempts = 0;
    const retryPlayer = new RenderPreviewPlayer(
      async (path) => {
        attempts += 1;
        if (attempts === 1) throw "outside watch roots";
        return urlOf(path);
      },
      () => audio2
    );
    await retryPlayer.play("/music/retry.wav");
    expect(retryPlayer.getSnapshot()).toMatchObject({
      filePath: null,
      playing: false,
      error: "outside watch roots",
      errorFilePath: "/music/retry.wav",
    });
    await retryPlayer.play("/music/retry.wav");
    expect(retryPlayer.getSnapshot()).toMatchObject({
      filePath: "/music/retry.wav",
      playing: true,
      error: null,
      errorFilePath: null,
    });

    audio2.emit("error");
    expect(retryPlayer.getSnapshot()).toMatchObject({
      filePath: "/music/retry.wav",
      playing: false,
      error: "Couldn't play that audio file.",
      errorFilePath: "/music/retry.wav",
    });
  });

  it("tracks time/duration, ignores infinite duration, clamps seek/seekBy, and rewinds on ended", async () => {
    const { player, audio } = playerWithAudio();
    await player.play("/music/first.wav");

    audio.duration = Number.POSITIVE_INFINITY;
    audio.emit("durationchange");
    expect(player.getSnapshot().duration).toBe(0);

    audio.duration = 100;
    audio.emit("durationchange");
    player.seek(50);
    expect(audio.currentTime).toBe(50);

    player.seekBy(AUDITION_SEEK_SECONDS);
    expect(audio.currentTime).toBe(60);
    player.seekBy(-AUDITION_SEEK_SECONDS * 20);
    expect(audio.currentTime).toBe(0);
    player.seekBy(AUDITION_SEEK_SECONDS * 20);
    expect(audio.currentTime).toBe(100);

    audio.emit("ended");
    expect(player.getSnapshot()).toMatchObject({
      playing: false,
      currentTime: 0,
    });
  });

  it("playFrom seeks once duration loads, jumps immediately if loaded, and drops pending jump on file switch", async () => {
    const { player, audio } = playerWithAudio();
    await player.playFrom("/music/first.wav", AUDITION_START);
    audio.duration = 210;
    audio.emit("durationchange");
    expect(audio.currentTime).toBeCloseTo(70, 5);

    await player.playFrom("/music/first.wav", 0.5);
    expect(audio.currentTime).toBe(105);

    const next = playerWithAudio();
    await next.player.playFrom("/music/second.wav", AUDITION_START);
    await next.player.play("/music/third.wav");
    next.audio.duration = 90;
    next.audio.emit("durationchange");
    expect(next.audio.currentTime).toBe(0);
  });

  it("keeps playing across card unsubscribes and cleans up element/listeners on release", async () => {
    const { player, audio, unsubscribe } = playerWithAudio();
    await player.play("/music/first.wav");
    audio.currentTime = 12;
    audio.emit("timeupdate");
    unsubscribe();

    expect(audio.paused).toBe(false);
    expect(player.getSnapshot()).toMatchObject({
      filePath: "/music/first.wav",
      playing: true,
      currentTime: 12,
    });

    player.release();
    expect(audio.paused).toBe(true);
    expect(audio.removedAttributes).toContain("src");
    expect(audio.listenerCount()).toBe(0);
    expect(player.getSnapshot()).toEqual({
      filePath: null,
      playing: false,
      currentTime: 0,
      duration: 0,
      error: null,
      errorFilePath: null,
    });
  });
});
