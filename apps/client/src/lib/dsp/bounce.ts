/**
 * Prints what the Lab plays: an `OfflineAudioContext` render of the current
 * source through the same `dsp-processor.js` module and the listener's
 * settings, encoded to 24-bit FLAC and downloaded directly to the listener's
 * device. Adding the rendered file to the track, as a version or an
 * attachment, is a separate, opt-in step ({@link uploadBounce}) so listeners can audition or keep local
 * prints without cluttering the project's files or hitting server upload caps.
 *
 * Independent of whether the Lab is engaged for live playback — a bounce at
 * every setting left default is still a valid print of the plain file, and
 * the Lab's `"player"` node transfers its decoded channels into worklet
 * memory rather than holding a reusable copy on the main thread — so this
 * downloads and decodes its own copy of the source rather than reaching into
 * the live Lab engine for one. Decoding straight into the render context
 * (fixed at {@link BOUNCE_SAMPLE_RATE}, never the live output's own rate)
 * has the browser resample the source to match, so a bounce is pitch- and
 * duration-correct regardless of the device's audio hardware rate. `bounce()`
 * always runs against the queue's current track, whose bytes the browser's
 * HTTP cache already holds from live playback (`private, max-age=3600` on
 * `/static`), so this second `fetch` is ordinarily served locally rather
 * than over the network.
 */

import type { PlaybackSource } from "@/components/music-player/player-engine";
import {
  tooBigMaximum,
  uploadAsset,
  uploadLimit,
} from "@/components/uploads/upload-client";
import { downloadBlob } from "@/lib/download";
import type {
  FlacEncodeRequest,
  FlacEncodeResponse,
} from "@/lib/dsp/flac-encode.worker";
import { loadSourceBytes, type LabEngineDeps } from "@/lib/dsp/lab-engine";
import { requestLabCopy } from "@/lib/dsp/lab-copy";
import {
  chainParams,
  playbackSpeed,
  type LabLoudness,
  type LabSettings,
} from "@/lib/dsp/lab-settings";
import { loadProcessor } from "@/lib/dsp/processor-module";
import {
  DSP_PROCESSOR,
  type PlayerCommand,
  type PlayerMessage,
  type PlayerRoleOptions,
} from "@/lib/dsp/processor-protocol";
import type {
  ActionError,
  Asset,
  LinkTrackAudiosResult,
} from "@workspace/api/api";
import { defaultFormatters } from "@workspace/ui/lib/formatters";
import { isActionError } from "@workspace/api/lib/action-result";
import { Chain, CHAIN_QUANTUM } from "@workspace/dsp/chain";
import { loadDsp } from "@workspace/dsp/host/browser";
import { isCoarsePointer } from "@workspace/ui/hooks/use-coarse-pointer";

/** The bounce's fixed render rate, independent of whatever rate live playback happens to run at. */
const BOUNCE_SAMPLE_RATE = 48000;
/** How often a render reports back while it's in flight. */
const CHECKPOINT_SECONDS = 5;
const CHANNELS = 2;

export type BounceRenderProgress =
  { phase: "rendering"; fraction: number } | { phase: "encoding" };

export type BounceInput = {
  source: PlaybackSource;
  settings: LabSettings;
  /** What `normalise` reads, as the live Lab has it. */
  loudness: LabLoudness;
  /** The match-EQ curve currently applied, from the engine. */
  curve: number[] | null;
  /** The downloaded file's name, already composed. */
  name: string;
};

export type BounceUploadInput = {
  file: File;
  projectId: number;
  trackId: number;
  as: BounceAs;
};

/** What a bounce becomes on its track. */
export type BounceAs = "version" | "attachment";

/** The bounce as the track now holds it; `version` is its number as one. */
export type AddedBounce = { id: number; name: string; version: number | null };

export type BounceDeps = LabEngineDeps & {
  /** Builds the offline context a render (or a decode probe) runs on. */
  createOfflineContext: (
    channels: number,
    length: number,
    sampleRate: number
  ) => OfflineAudioContext;
  /** Encodes the rendered channels to a FLAC file's bytes, off the main thread. */
  encode: (
    channels: Float32Array[],
    sampleRate: number,
    signal?: AbortSignal
  ) => Promise<ArrayBuffer>;
  /** Saves the encoded bounce to the listener's device. */
  download: (blob: Blob, fileName: string) => void;
  /** The largest file, in bytes, the server accepts as an upload. */
  uploadLimit: () => Promise<number | ActionError>;
  upload: (
    file: File,
    projectId: number,
    onProgress?: (fraction: number) => void
  ) => Promise<Asset | ActionError>;
  attach: (
    assetId: number,
    parentKind: "track",
    parentId: number
  ) => Promise<Asset | ActionError>;
  addVersion: (
    trackId: number,
    assetIds: number[]
  ) => Promise<LinkTrackAudiosResult | ActionError>;
};

export type BounceUploadDeps = Pick<
  BounceDeps,
  "uploadLimit" | "upload" | "attach" | "addVersion"
>;

/** The failure an upload reports when the rendered file is over the server's
 *  upload cap. A size in whole units has no decimal sign for a locale to
 *  change, so the default formatter set writes it as any viewer's would. */
function overCap(size: number, maxBytes: number) {
  const mb = (bytes: number) => defaultFormatters().bytes(bytes, 0);
  return {
    error: `This bounce is ${mb(size)}; uploads are limited to ${mb(maxBytes)}.`,
  };
}

/** Raises the abort reason once the caller has moved on, so a render or upload
 *  already in flight stops short of downloading, uploading or attaching for a
 *  track nobody is bouncing anymore. */
function abortReason(signal?: AbortSignal): unknown {
  return signal?.reason ?? new DOMException("Aborted", "AbortError");
}

function assertNotAborted(signal: AbortSignal): void {
  if (signal.aborted) throw abortReason(signal);
}

/** The chain's latency at `settings`, in samples at {@link BOUNCE_SAMPLE_RATE}. */
async function probeChain(
  settings: LabSettings,
  loudness: LabLoudness,
  curve: number[] | null
): Promise<number> {
  const dsp = await loadDsp();
  const chain = new Chain(dsp, BOUNCE_SAMPLE_RATE, CHAIN_QUANTUM);
  try {
    const { values, bypass } = chainParams(settings, loudness);
    for (const [param, value] of values) chain.set(param, value);
    for (const [block, bypassed] of bypass) chain.setBypass(block, bypassed);
    if (curve) chain.setEqCurve(curve);
    return chain.latency;
  } finally {
    chain.free();
  }
}

/**
 * Waits for the `"player"` role's answer to a `load`: `duration` once the
 * source sits in module memory, or `failed` — most often a phone out of
 * memory for the file's size — which must stop the render rather than let it
 * run against an empty source and print silence.
 */
function waitForLoad(node: AudioWorkletNode): Promise<void> {
  return new Promise((resolve, reject) => {
    node.port.onmessage = (event: MessageEvent<PlayerMessage>) => {
      const message = event.data;
      if (message.type === "duration") resolve();
      else if (message.type === "failed") {
        reject(new Error("There is not enough memory for this file here"));
      }
    };
    node.onprocessorerror = () => {
      reject(new Error("The Lab could not load its processor"));
    };
  });
}

/** Runs the render itself: a `"player"` node fed `channels`, pulled through to `length` output frames. */
async function renderChannels(
  channels: Float32Array[],
  length: number,
  settings: LabSettings,
  loudness: LabLoudness,
  curve: number[] | null,
  deps: BounceDeps,
  onProgress: (status: BounceRenderProgress) => void,
  signal: AbortSignal
): Promise<AudioBuffer> {
  const ctx = deps.createOfflineContext(CHANNELS, length, BOUNCE_SAMPLE_RATE);
  const processor = await loadProcessor(ctx);
  if (!processor.ok) {
    throw new Error(
      processor.reason === "unsupported"
        ? "This browser cannot run the Lab"
        : "The Lab could not load its processor"
    );
  }

  const node = new AudioWorkletNode(ctx, DSP_PROCESSOR, {
    numberOfInputs: 0,
    numberOfOutputs: 1,
    outputChannelCount: [CHANNELS],
    processorOptions: {
      role: "player",
      module: processor.module,
    } satisfies PlayerRoleOptions,
  });
  node.connect(ctx.destination);

  try {
    const send = (command: PlayerCommand, transfer: Transferable[] = []) =>
      node.port.postMessage(command, transfer);

    const { values, bypass } = chainParams(settings, loudness);
    send({ type: "params", values, bypass });
    if (curve) send({ type: "curve", gains: curve });
    const loaded = waitForLoad(node);
    send(
      { type: "load", slot: "a", channels },
      channels.map((c) => c.buffer)
    );
    await loaded;
    node.port.onmessage = null;
    assertNotAborted(signal);

    send({ type: "play" });

    const totalSeconds = length / BOUNCE_SAMPLE_RATE;
    onProgress({ phase: "rendering", fraction: 0 });
    for (
      let at = CHECKPOINT_SECONDS;
      at < totalSeconds;
      at += CHECKPOINT_SECONDS
    ) {
      const checkpoint = at;
      void ctx.suspend(checkpoint).then(() => {
        if (signal.aborted) return;
        onProgress({
          phase: "rendering",
          fraction: Math.min(1, checkpoint / totalSeconds),
        });
        return ctx.resume();
      });
    }

    const rendered = await ctx.startRendering();
    if (!signal.aborted) onProgress({ phase: "rendering", fraction: 1 });
    return rendered;
  } finally {
    node.disconnect();
  }
}

/**
 * Renders `input.source` through the current chain, encodes it to 24-bit FLAC,
 * triggers a local download on the current device, and resolves with the
 * encoded `File` so the listener can optionally upload it afterwards. Rejects
 * once `signal` aborts, checked between every phase, so a bounce nobody is
 * waiting on anymore never encodes or saves a file for an old track.
 */
export async function bounce(
  input: BounceInput,
  deps: BounceDeps,
  onProgress: (status: BounceRenderProgress) => void,
  signal: AbortSignal
): Promise<File> {
  const decodeCtx = deps.createOfflineContext(CHANNELS, 1, BOUNCE_SAMPLE_RATE);
  const { buffer } = await loadSourceBytes(
    input.source,
    deps,
    () => {},
    signal
  );
  assertNotAborted(signal);
  const decoded = await decodeCtx.decodeAudioData(buffer);
  assertNotAborted(signal);

  const speed = playbackSpeed(input.settings);
  const latency = await probeChain(input.settings, input.loudness, input.curve);
  const length = Math.ceil(decoded.length / speed) + latency;

  const channels = Array.from(
    { length: Math.min(CHANNELS, decoded.numberOfChannels) },
    (_, i) => decoded.getChannelData(i).slice()
  );

  const rendered = await renderChannels(
    channels,
    length,
    input.settings,
    input.loudness,
    input.curve,
    deps,
    onProgress,
    signal
  );
  assertNotAborted(signal);

  onProgress({ phase: "encoding" });
  const renderedChannels = Array.from(
    { length: rendered.numberOfChannels },
    (_, i) => rendered.getChannelData(i).slice()
  );
  const flac = await deps.encode(renderedChannels, BOUNCE_SAMPLE_RATE, signal);
  assertNotAborted(signal);

  const file = new File([flac], input.name, { type: "audio/flac" });
  deps.download(file, file.name);
  return file;
}

/**
 * Uploads an already-rendered bounce file and adds it to the track, as the
 * next version or as an attachment. Checks
 * the server's upload cap against the file's exact size before sending bytes,
 * reports upload progress through `onProgress`, and maps a server `too_big`
 * refusal to the same message. Rejects once `signal` aborts so a settled upload
 * never attaches for a track the listener has moved past.
 */
export async function uploadBounce(
  input: BounceUploadInput,
  deps: BounceUploadDeps,
  onProgress: (fraction: number) => void,
  signal: AbortSignal
): Promise<AddedBounce | ActionError> {
  const maxBytes = await deps.uploadLimit();
  if (typeof maxBytes !== "number") return maxBytes;
  assertNotAborted(signal);

  if (input.file.size > maxBytes) return overCap(input.file.size, maxBytes);

  onProgress(0);
  const uploaded = await deps.upload(input.file, input.projectId, onProgress);
  assertNotAborted(signal);
  if (isActionError(uploaded)) {
    const maximum = tooBigMaximum(uploaded);
    return maximum == null ? uploaded : overCap(input.file.size, maximum);
  }

  if (input.as === "version") {
    const linked = await deps.addVersion(input.trackId, [uploaded.id]);
    if (isActionError(linked)) return linked;
    const added = linked.audios.find((audio) => audio.assetId === uploaded.id);
    return {
      id: uploaded.id,
      name: uploaded.name,
      version: added?.version ?? null,
    };
  }

  const attached = await deps.attach(uploaded.id, "track", input.trackId);
  return isActionError(attached)
    ? attached
    : { id: attached.id, name: attached.name, version: null };
}

/** Encodes in a fresh worker, torn down once it answers or `signal` aborts. */
function encodeInWorker(
  channels: Float32Array[],
  sampleRate: number,
  signal?: AbortSignal
): Promise<ArrayBuffer> {
  if (signal?.aborted) {
    return Promise.reject(abortReason(signal));
  }
  return new Promise((resolve, reject) => {
    const worker = new Worker(
      new URL("./flac-encode.worker.ts", import.meta.url),
      { type: "module" }
    );
    const cleanup = () => {
      signal?.removeEventListener("abort", onAbort);
      worker.onmessage = null;
      worker.onerror = null;
      worker.terminate();
    };
    const onAbort = () => {
      cleanup();
      reject(abortReason(signal));
    };
    signal?.addEventListener("abort", onAbort, { once: true });
    worker.onmessage = (event: MessageEvent<FlacEncodeResponse>) => {
      cleanup();
      const response = event.data;
      if (response.ok) resolve(response.flac);
      else reject(new Error(response.reason));
    };
    worker.onerror = (event) => {
      cleanup();
      reject(new Error(event.message || "The bounce could not be encoded"));
    };
    const request: FlacEncodeRequest = { sampleRate, channels };
    worker.postMessage(
      request,
      channels.map((channel) => channel.buffer)
    );
  });
}

/**
 * `attachAssetTo` is a server action, whose module reaches `server-only`
 * through `lib/server-api.ts`; a plain `import` of it here would drag that
 * into every module that imports `bounce.ts`, including the store under
 * `bun test`. A dynamic import defers that until a bounce actually attaches,
 * which never happens in a test that injects its own `attach`.
 */
const attach: BounceDeps["attach"] = (assetId, parentKind, parentId) =>
  import("@/actions/assets").then(({ attachAssetTo }) =>
    attachAssetTo(assetId, parentKind, parentId)
  );

/** Adds the bounce as a version, imported when it is needed for the same reason. */
const addVersion: BounceDeps["addVersion"] = (trackId, assetIds) =>
  import("@/actions/track-audios").then(({ linkTrackAudios }) =>
    linkTrackAudios(trackId, assetIds)
  );

/** The browser's bounce dependencies: the Lab's own download and copy
 *  fallback, a real offline context, a worker encode, a browser file save,
 *  the server's upload cap, and the existing upload and attach calls. */
export function defaultBounceDeps(): BounceDeps {
  return {
    fetch: (input, init) => fetch(input, init),
    coarse: isCoarsePointer,
    requestCopy: requestLabCopy,
    createOfflineContext: (channels, length, sampleRate) =>
      new OfflineAudioContext(channels, length, sampleRate),
    encode: encodeInWorker,
    download: downloadBlob,
    uploadLimit,
    upload: uploadAsset,
    attach,
    addVersion,
  };
}
