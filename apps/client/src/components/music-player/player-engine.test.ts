import { afterEach, describe, expect, it, jest, mock } from "bun:test";
import { stubGlobal, unstubAllGlobals } from "@workspace/test/globals";

import { createAudioOutput } from "@/lib/dsp/audio-output";
import { createAudioEngine, type AudioEngineEvents } from "./player-engine";

const engineWith = (e: AudioEngineEvents) =>
  createAudioEngine(e, createAudioOutput());

const events: AudioEngineEvents = {
  play: () => {},
  pause: () => {},
  ended: () => {},
  duration: () => {},
  error: () => {},
  spectrum: () => {},
};

const track = { src: "https://example.test/a.mp3", assetId: 1 };

/**
 * The parts of `HTMLAudioElement` the engine touches. `pinVolume` reproduces
 * iOS Safari, where a write to `volume` is dropped and the property reads back
 * as 1.
 */
function audioStub({ pinVolume }: { pinVolume: boolean }) {
  return class {
    written = 1;
    muted = false;
    playbackRate = 1;
    preservesPitch = false;
    preload = "";
    loadCount = 0;
    currentTime = 0;
    duration = 0;
    paused = true;
    src = "";
    error: { message: string } | null = null;
    playRejection: Error | null = null;
    private handlers = new Map<string, Set<() => void>>();

    get volume() {
      return pinVolume ? 1 : this.written;
    }
    set volume(value: number) {
      this.written = value;
    }

    addEventListener(type: string, handler: () => void) {
      const forType = this.handlers.get(type) ?? new Set<() => void>();
      forType.add(handler);
      this.handlers.set(type, forType);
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
      if (this.playRejection) return Promise.reject(this.playRejection);
      this.paused = false;
      return Promise.resolve();
    }
    emit(type: string) {
      this.handlers.get(type)?.forEach((handler) => handler());
    }
  };
}

function stubTwoAudios({ pinVolume }: { pinVolume: boolean }) {
  type Stub = InstanceType<ReturnType<typeof audioStub>>;
  const Base = audioStub({ pinVolume });
  const created: Stub[] = [];
  class Tracked extends Base {
    constructor() {
      super();
      created.push(this);
    }
  }
  stubGlobal("Audio", Tracked);
  return {
    created,
    playback: () => created[0]!,
    probe: () => created[1]!,
  };
}

function stubAudioContext({ startsRunning }: { startsRunning: boolean }) {
  const param = () => ({
    value: 0,
    setValueAtTime() {},
    cancelScheduledValues() {},
    linearRampToValueAtTime() {},
  });
  const created: FakeContext[] = [];

  class FakeContext {
    state = "suspended";
    closed = false;
    currentTime = 0;
    destination = {};
    audioWorklet = undefined;
    routed: unknown[] = [];

    constructor() {
      created.push(this);
    }
    resume() {
      if (startsRunning) this.state = "running";
      return Promise.resolve();
    }
    close() {
      this.closed = true;
      this.state = "closed";
      return Promise.resolve();
    }
    createGain() {
      return { gain: param(), connect() {} };
    }
    createAnalyser() {
      return { connect() {} };
    }
    createMediaElementSource(element: unknown) {
      this.routed.push(element);
      return { connect() {} };
    }
  }

  stubGlobal("window", { AudioContext: FakeContext });
  return { created, only: () => created[0]! };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

afterEach(() => unstubAllGlobals());

describe("createAudioEngine basics", () => {
  it("detects volumeControllable from whether volume writes stick (iOS Safari probe)", () => {
    stubGlobal("Audio", audioStub({ pinVolume: false }));
    expect(engineWith(events).volumeControllable).toBe(true);

    stubGlobal("Audio", audioStub({ pinVolume: true }));
    expect(engineWith(events).volumeControllable).toBe(false);
  });

  it("uses playback and probe elements only, applying load, seek, and prefs to playback", () => {
    const stub = stubTwoAudios({ pinVolume: false });
    const engine = engineWith(events);

    engine.load(track);
    engine.seek(42);
    engine.applyPrefs({
      volume: 0.4,
      muted: true,
      repeat: "off",
      shuffle: false,
    });

    expect(stub.created).toHaveLength(2);
    expect(stub.playback().preload).toBe("metadata");
    expect(stub.playback().src).toBe("https://example.test/a.mp3");
    expect(stub.playback().currentTime).toBe(42);
    expect(stub.playback().muted).toBe(true);
    expect(stub.playback().volume).toBe(0.4);
    expect(stub.probe().src).toBe("");
  });

  it("sets preload='metadata' on created voices and compare elements", () => {
    const stub = stubTwoAudios({ pinVolume: false });
    const engine = engineWith(events);

    expect(stub.playback().preload).toBe("metadata");

    engine.load(track);
    engine.compare.start({ src: "https://example.test/b.mp3", assetId: 2 });

    expect(stub.created).toHaveLength(3);
    expect(stub.created[2]!.preload).toBe("metadata");
  });

  it("defers audio buffering on deferred load until play() or seek() runs", () => {
    const stub = stubTwoAudios({ pinVolume: false });
    const engine = engineWith(events);

    engine.load(track, { defer: true });
    expect(stub.playback().preload).toBe("none");
    expect(stub.playback().src).toBe("https://example.test/a.mp3");
    expect(stub.playback().loadCount).toBe(0);

    engine.play();
    expect(stub.playback().preload).toBe("metadata");
    expect(stub.playback().loadCount).toBe(1);
    expect(stub.playback().paused).toBe(false);

    // Seeking before play also flushes the deferred load and re-applies on loadedmetadata.
    engine.load(
      { src: "https://example.test/b.mp3", assetId: 2 },
      { defer: true }
    );
    expect(stub.playback().preload).toBe("none");
    expect(stub.playback().loadCount).toBe(1);

    engine.seek(37);
    expect(stub.playback().preload).toBe("metadata");
    expect(stub.playback().loadCount).toBe(2);
    expect(stub.playback().currentTime).toBe(37);

    // Simulate browser resetting currentTime during async load before loadedmetadata.
    stub.playback().currentTime = 0;
    stub.playback().emit("loadedmetadata");
    expect(stub.playback().currentTime).toBe(37);
  });
});

describe("createAudioEngine load failure", () => {
  const failed = { message: "MEDIA_ELEMENT_ERROR: Format error" };

  it("reports element errors with assetId and message (or empty string) and ignores errors after stop", () => {
    const stub = stubTwoAudios({ pinVolume: false });
    const reports: [number, string][] = [];
    const engine = engineWith({
      ...events,
      error: (assetId, message) => reports.push([assetId, message]),
    });
    engine.load(track);

    stub.playback().error = failed;
    stub.playback().emit("error");
    stub.playback().error = null;
    stub.playback().emit("error");
    expect(reports).toEqual([
      [1, failed.message],
      [1, ""],
    ]);

    engine.stop();
    stub.playback().emit("error");
    expect(reports).toHaveLength(2);
  });

  it("reports rejected play() only when the element is in error, staying silent on NotAllowedError", async () => {
    const stub = stubTwoAudios({ pinVolume: false });
    const reports: [number, string][] = [];
    const engine = engineWith({
      ...events,
      error: (assetId, message) => reports.push([assetId, message]),
    });
    engine.load(track);

    stub.playback().playRejection = new DOMException("", "NotAllowedError");
    engine.play();
    await settle();
    expect(reports).toEqual([]);

    stub.playback().error = failed;
    stub.playback().playRejection = new DOMException("", "NotSupportedError");
    engine.play();
    await settle();
    expect(reports).toEqual([[1, failed.message]]);
  });
});

describe("createAudioEngine analysis routing", () => {
  it("plays with no or lazy AudioContext without building a graph until requested", () => {
    stubTwoAudios({ pinVolume: false });
    expect(() => engineWith(events).play()).not.toThrow();

    const context = stubAudioContext({ startsRunning: true });
    const engine = engineWith(events);
    engine.load(track);
    engine.play();

    expect(context.created).toHaveLength(0);
    expect(engine.analyser).toBeNull();
  });

  it("routes the playback element once and exposes an analyser across repeated requests", async () => {
    const stub = stubTwoAudios({ pinVolume: false });
    const context = stubAudioContext({ startsRunning: true });
    const engine = engineWith(events);

    engine.requestAnalysis(false);
    engine.requestAnalysis(false);
    await settle();
    engine.requestAnalysis(false);
    await settle();

    expect(context.created).toHaveLength(1);
    expect(engine.analyser).not.toBeNull();
    expect(context.only().routed).toEqual([stub.playback()]);
  });

  it("skips building a graph on coarse pointers unless the policy allows analysis on touch", async () => {
    const stub = stubTwoAudios({ pinVolume: false });
    const context = stubAudioContext({ startsRunning: true });
    stubGlobal("window", {
      ...(globalThis.window as object),
      matchMedia: (query: string) => ({
        matches: query === "(pointer: coarse)",
      }),
    });
    const engine = engineWith(events);

    engine.requestAnalysis(false);
    await settle();
    expect(context.created).toHaveLength(0);
    expect(engine.analyser).toBeNull();

    engine.requestAnalysis(true);
    await settle();
    expect(context.only().routed).toEqual([stub.playback()]);
  });

  it("backs out and closes the context without routing elements when AudioContext will not start", async () => {
    stubTwoAudios({ pinVolume: false });
    const context = stubAudioContext({ startsRunning: false });
    const engine = engineWith(events);

    engine.requestAnalysis(false);
    await settle();

    expect(context.only().routed).toEqual([]);
    expect(context.only().closed).toBe(true);
    expect(engine.analyser).toBeNull();
  });
});

describe("createAudioEngine plain comparison", () => {
  it("syncs B muted without AudioContext, swaps audible side by mute flags, and respects user mute", () => {
    const stub = stubTwoAudios({ pinVolume: false });
    const engine = engineWith(events);
    engine.load(track);
    engine.play();
    stub.playback().currentTime = 12;

    engine.compare.start({ src: "https://example.test/b.mp3", assetId: 2 });
    const b = stub.created[2]!;
    expect(b.muted).toBe(true);
    b.emit("loadedmetadata");
    expect(b.currentTime).toBe(12);
    expect(b.paused).toBe(false);
    expect(engine.analyser).toBeNull();

    engine.compare.route("b", { a: 1, b: 1 });
    expect(stub.playback().muted).toBe(true);
    expect(b.muted).toBe(false);

    // Listener mute silences both sides; unmuting restores only the active side (B).
    engine.applyPrefs({
      volume: 1,
      muted: true,
      repeat: "off",
      shuffle: false,
    });
    expect(stub.playback().muted).toBe(true);
    expect(b.muted).toBe(true);
    engine.applyPrefs({
      volume: 1,
      muted: false,
      repeat: "off",
      shuffle: false,
    });
    expect(stub.playback().muted).toBe(true);
    expect(b.muted).toBe(false);

    engine.compare.route("a", { a: 1, b: 1 });
    expect(stub.playback().muted).toBe(false);
    expect(b.muted).toBe(true);
  });

  it("carries seek, rate, and restart onto the compared element", () => {
    const stub = stubTwoAudios({ pinVolume: false });
    const engine = engineWith(events);
    engine.load(track);
    engine.compare.start({ src: "https://example.test/b.mp3", assetId: 2 });
    const b = stub.created[2]!;

    engine.seek(30);
    engine.setRate(1.5);
    expect(b.currentTime).toBe(30);
    expect(b.playbackRate).toBe(1.5);

    stub.playback().currentTime = 45;
    b.currentTime = 45;
    engine.restart();
    expect(stub.playback().currentTime).toBe(0);
    expect(b.currentTime).toBe(0);
  });

  it("promotes B onto the playback element when ending on B, and keeps A when ending on A", () => {
    const keepA = stubTwoAudios({ pinVolume: false });
    const engineA = engineWith(events);
    engineA.load(track);
    engineA.compare.start({ src: "https://example.test/b.mp3", assetId: 2 });
    engineA.compare.end("a");
    expect(keepA.playback().src).toBe("https://example.test/a.mp3");

    const keepB = stubTwoAudios({ pinVolume: false });
    const engineB = engineWith(events);
    engineB.load(track);
    engineB.compare.start({ src: "https://example.test/b.mp3", assetId: 2 });
    const b = keepB.created[2]!;
    b.currentTime = 5;
    engineB.compare.end("b");
    expect(keepB.playback().src).toBe("https://example.test/b.mp3");
    expect(keepB.playback().currentTime).toBe(5);
  });

  it("tears down compareB and unmutes primary when load or stop interrupts active B playback", () => {
    const stub = stubTwoAudios({ pinVolume: false });
    const engine = engineWith(events);
    engine.load(track);
    engine.play();
    engine.compare.start({ src: "https://example.test/b.mp3", assetId: 2 });
    const b = stub.created[2]!;
    b.emit("loadedmetadata");
    engine.compare.route("b", { a: 1, b: 1 });
    expect(stub.playback().muted).toBe(true);
    expect(b.paused).toBe(false);

    engine.load({ src: "https://example.test/next.mp3", assetId: 3 });
    engine.play();
    expect(b.paused).toBe(true);
    expect(b.src).toBe("");
    expect(stub.playback().muted).toBe(false);
    expect(stub.playback().src).toBe("https://example.test/next.mp3");

    engine.compare.start({ src: "https://example.test/b2.mp3", assetId: 4 });
    const b2 = stub.created[3]!;
    b2.emit("loadedmetadata");
    engine.compare.route("b", { a: 1, b: 1 });
    expect(stub.playback().muted).toBe(true);
    engine.stop();
    expect(b2.paused).toBe(true);
    expect(b2.src).toBe("");
    expect(stub.playback().muted).toBe(false);
  });

  it("restores B playback position on loadedmetadata when src reassignment resets currentTime, and cancels on explicit seek", () => {
    const stub = stubTwoAudios({ pinVolume: false });
    const engine = engineWith(events);
    engine.load(track);
    engine.play();
    engine.compare.start({ src: "https://example.test/b.mp3", assetId: 2 });
    const b = stub.created[2]!;
    b.emit("loadedmetadata");
    b.currentTime = 42.5;

    // Simulate real browser behavior where reassigning src / load() resets currentTime to 0 until loadedmetadata.
    const primaryEl = stub.playback();
    primaryEl.load = () => {
      primaryEl.currentTime = 0;
    };

    engine.compare.end("b");
    // Simulate a browser dropping any pre-metadata currentTime write.
    primaryEl.currentTime = 0;
    primaryEl.emit("loadedmetadata");
    expect(primaryEl.src).toBe("https://example.test/b.mp3");
    expect(primaryEl.currentTime).toBe(42.5);
    expect(primaryEl.paused).toBe(false);

    // An explicit seek before loadedmetadata must win over the pending B restore.
    engine.compare.start({ src: "https://example.test/b2.mp3", assetId: 3 });
    const b2 = stub.created[3]!;
    b2.emit("loadedmetadata");
    b2.currentTime = 18;
    engine.compare.end("b");
    engine.seek(90);
    primaryEl.emit("loadedmetadata");
    expect(primaryEl.currentTime).toBe(90);
  });
});

describe("createAudioEngine crossfade", () => {
  afterEach(() => jest.useRealTimers());

  const next = { src: "https://example.test/next.mp3", assetId: 2 };
  const prefs = (volume: number) => ({
    volume,
    muted: false,
    repeat: "off" as const,
    shuffle: false,
  });

  function playing({ pinVolume = false, volume = 0.8 } = {}) {
    const stub = stubTwoAudios({ pinVolume });
    const heard = {
      ended: mock(),
      duration: mock<(seconds: number) => void>(),
      play: mock(),
      pause: mock(),
    };
    const engine = engineWith({ ...events, ...heard });
    engine.applyPrefs(prefs(volume));
    engine.load(track);
    engine.play();
    return { stub, engine, heard, incoming: () => stub.created[2]! };
  }

  it("refuses crossfade on iOS pinned volume when unrouted, but fades on the graph once routed", async () => {
    const unrouted = playing({ pinVolume: true });
    expect(unrouted.engine.crossfade(next, 3)).toBe(false);
    expect(unrouted.stub.created).toHaveLength(2);
    expect(unrouted.stub.playback().src).toBe(track.src);

    const stub = stubTwoAudios({ pinVolume: true });
    const context = stubAudioContext({ startsRunning: true });
    const engine = engineWith(events);
    engine.load(track);
    engine.requestAnalysis(false);
    await settle();

    expect(engine.crossfade(next, 2)).toBe(true);
    expect(context.only().routed).toEqual([stub.playback(), stub.created[2]!]);
  });

  it("fades volumes across elements, applies live volume changes, and releases outgoing element", () => {
    jest.useFakeTimers();
    const { stub, engine, incoming } = playing({ volume: 1 });

    expect(engine.crossfade(next, 2)).toBe(true);
    expect(incoming().src).toBe(next.src);
    expect(incoming().paused).toBe(false);
    expect(incoming().volume).toBe(0);

    jest.advanceTimersByTime(1000);
    expect(stub.playback().volume).toBeCloseTo(0.5, 1);
    expect(incoming().volume).toBeCloseTo(0.5, 1);

    engine.applyPrefs(prefs(0.5));
    expect(stub.playback().volume).toBeCloseTo(0.25, 1);
    expect(incoming().volume).toBeCloseTo(0.25, 1);

    jest.advanceTimersByTime(1000);
    expect(stub.playback().volume).toBe(0);
    expect(incoming().volume).toBeCloseTo(0.5, 5);

    jest.advanceTimersByTime(1000);
    expect(stub.playback().paused).toBe(true);
    expect(stub.playback().src).toBe("");
  });

  it("speaks for the incoming element alone and reuses the outgoing element on subsequent crossfades", () => {
    const { stub, engine, heard, incoming } = playing();
    engine.crossfade(next, 2);

    stub.playback().emit("ended");
    expect(heard.ended).not.toHaveBeenCalled();
    expect(stub.playback().paused).toBe(true);
    expect(stub.playback().src).toBe("");

    incoming().duration = 200;
    incoming().emit("durationchange");
    expect(heard.duration).toHaveBeenLastCalledWith(200);
    incoming().currentTime = 1.5;
    expect(engine.time).toBe(1.5);

    engine.crossfade(track, 2);
    expect(stub.created).toHaveLength(3);
    expect(stub.playback().src).toBe(track.src);
  });

  it("cuts crossfade immediately on pause, seek, or load, and refuses overlapping a plain comparison", () => {
    jest.useFakeTimers();
    for (const cut of [
      (engine: ReturnType<typeof engineWith>) => engine.pause(),
      (engine: ReturnType<typeof engineWith>) => engine.seek(30),
      (engine: ReturnType<typeof engineWith>) => engine.load(track),
    ]) {
      const { stub, engine, incoming } = playing();
      engine.crossfade(next, 4);
      jest.advanceTimersByTime(1000);

      cut(engine);
      jest.advanceTimersByTime(50);

      expect(stub.playback().paused).toBe(true);
      expect(stub.playback().src).toBe("");
      expect(incoming().volume).toBeCloseTo(0.8, 5);
    }

    const { stub, engine } = playing();
    engine.compare.start({ src: "https://example.test/b.mp3", assetId: 3 });
    expect(engine.crossfade(next, 2)).toBe(false);
    expect(stub.playback().src).toBe(track.src);
  });
});

describe("createAudioEngine hand-over", () => {
  it("pauses immediately on unrouted fadeOut and re-asserts playbackRate after loadedmetadata", () => {
    const stub = stubTwoAudios({ pinVolume: false });
    const engine = engineWith(events);
    engine.setRate(1.3);
    engine.load(track);
    engine.play();

    stub.playback().playbackRate = 1;
    stub.playback().emit("loadedmetadata");
    expect(stub.playback().playbackRate).toBe(1.3);

    engine.fadeOut(0.012);
    expect(stub.playback().paused).toBe(true);
    expect(engine.playing).toBe(false);
  });
});
