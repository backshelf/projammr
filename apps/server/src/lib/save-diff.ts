import { DAWS, type Daw, type SetMeta } from "@workspace/dit/wasm";
import { type DeepDiff, diffSave } from "@workspace/session-diff";
import { and, eq } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import { z } from "zod";
import { db } from "../db/index.js";
import { resolveState } from "../db/queries/commits.js";
import { commits } from "../db/schema/repos.js";
import type { SampleRef } from "../db/schema/samples.js";
import { type SaveMeta, saves } from "../db/schema/saves.js";
import { sessions } from "../db/schema/sessions.js";
import { deepDiffSaves } from "./dit.js";
import { errorFields, log } from "./log.js";

const logger = log("deep-diff");

const chipSchema = z.object({
  kind: z.string(),
  label: z.string(),
  sign: z.enum(["add", "remove"]).optional(),
  from: z.string().optional(),
  to: z.string().optional(),
});

const readoutSchema = z.discriminatedUnion("gauge", [
  z.object({
    gauge: z.literal("ruler"),
    label: z.string(),
    /** The ruler's own geometry; how it words a stop is the client's. */
    min: z.number(),
    max: z.number(),
    stops: z.array(z.number()),
    unit: z.string().optional(),
    from: z.number().nullable(),
    to: z.number(),
  }),
  z.object({
    gauge: z.literal("meters"),
    label: z.string(),
    meters: z.array(
      z.object({ label: z.string(), from: z.number(), to: z.number() })
    ),
  }),
  z.object({
    gauge: z.literal("transition"),
    label: z.string(),
    from: z.string().nullable(),
    to: z.string(),
  }),
]);

const deviceRowSchema = z.object({
  name: z.string(),
  status: z.enum(["same", "added", "removed"]),
  origin: z.enum(["builtin", "plugin"]),
  host: z.string().optional(),
});

const trackRowSchema = z.object({
  key: z.string(),
  kind: z.string(),
  name: z.string(),
  was: z.string().optional(),
  status: z.enum(["same", "added", "removed", "renamed", "changed"]),
  devices: z.array(deviceRowSchema),
  id: z.number().optional(),
  groupId: z.number().optional(),
  color: z.string().optional(),
});

/**
 * `@workspace/session-diff`'s `SaveDiff` as it crosses the wire: the same
 * model the client draws, with each ruler readout reduced to its geometry
 * (its formatting functions do not serialise).
 */
export const saveDiffSchema = z.object({
  /** The save ids the two state references resolved to. */
  from: z.number().int(),
  to: z.number().int(),
  first: z.boolean(),
  changed: z.boolean(),
  chips: z.array(chipSchema),
  readouts: z.array(readoutSchema),
  structure: z
    .object({ rows: z.array(trackRowSchema), truncated: z.boolean() })
    .nullable(),
  samples: z.object({
    added: z.array(z.string()),
    removed: z.array(z.string()),
  }),
  colors: z.boolean(),
});

export type SaveDiffWire = z.infer<typeof saveDiffSchema>;

const deepChangeStatusSchema = z.enum(["added", "removed", "changed"]);

const deepNumberChangeSchema = z.object({
  from: z.number().nullable(),
  to: z.number().nullable(),
});

const deepBooleanChangeSchema = z.object({
  from: z.boolean().nullable(),
  to: z.boolean().nullable(),
});

const deepStringChangeSchema = z.object({
  from: z.string().nullable(),
  to: z.string().nullable(),
});

const deepSendDiffSchema = z.object({
  target: z.string(),
  fromDb: z.number().nullable(),
  toDb: z.number().nullable(),
});

const deepMixerDiffSchema = z.object({
  volumeDb: deepNumberChangeSchema.nullable().optional(),
  pan: deepNumberChangeSchema.nullable().optional(),
  muted: deepBooleanChangeSchema.nullable().optional(),
  sends: z.array(deepSendDiffSchema),
});

const deepRoutingDiffSchema = z.object({
  input: deepStringChangeSchema.nullable().optional(),
  output: deepStringChangeSchema.nullable().optional(),
});

const deepDeviceParamDiffSchema = z.object({
  name: z.string(),
  from: z.string().nullable(),
  to: z.string().nullable(),
});

const deepDeviceDiffSchema = z.object({
  name: z.string(),
  tag: z.string(),
  status: deepChangeStatusSchema,
  isPlugin: z.boolean(),
  bypassed: deepBooleanChangeSchema.nullable().optional(),
  params: z.array(deepDeviceParamDiffSchema),
  moreParamsCount: z.number().int().nonnegative().optional(),
  blobChanged: z.boolean(),
  rackChanged: z.boolean(),
});

const deepMidiSummarySchema = z.object({
  noteCountBefore: z.number().int().nonnegative(),
  noteCountAfter: z.number().int().nonnegative(),
  minKey: z.number().int().nullable(),
  maxKey: z.number().int().nullable(),
  maxPolyphony: z.number().int().nonnegative(),
});

const deepClipDiffSchema = z.object({
  kind: z.enum(["audio", "midi"]),
  name: z.string(),
  status: deepChangeStatusSchema,
  sampleName: z.string().nullable().optional(),
  barRange: z.tuple([z.number(), z.number()]).nullable().optional(),
  locator: z.string().nullable().optional(),
  disabled: deepBooleanChangeSchema.nullable().optional(),
  contentChanged: z.boolean(),
  midiSummary: deepMidiSummarySchema.nullable().optional(),
});

const deepAutomationDiffSchema = z.object({
  target: z.string(),
  status: deepChangeStatusSchema,
});

const deepTrackDiffSchema = z.object({
  id: z.number().int().nullable(),
  name: z.string(),
  previousName: z.string().nullable().optional(),
  kind: z.enum(["audio", "midi", "return", "group", "master", "other"]),
  status: deepChangeStatusSchema,
  groupPath: z.array(z.string()).optional(),
  mixer: deepMixerDiffSchema.nullable().optional(),
  routing: deepRoutingDiffSchema.nullable().optional(),
  frozen: deepBooleanChangeSchema.nullable().optional(),
  devices: z.array(deepDeviceDiffSchema),
  clips: z.array(deepClipDiffSchema),
  automation: z.array(deepAutomationDiffSchema),
});

const deepSectionDiffSchema = z.object({
  tag: z.string(),
  status: deepChangeStatusSchema,
  mixer: deepMixerDiffSchema.nullable().optional(),
  devices: z.array(deepDeviceDiffSchema),
  automation: z.array(deepAutomationDiffSchema),
  details: z.array(z.string()),
});

/** `@workspace/session-diff`'s `DeepDiff` schema on the wire. */
const deepDiffSchema = z.object({
  tracks: z.array(deepTrackDiffSchema),
  sections: z.array(deepSectionDiffSchema),
  samplesReplaced: z.array(z.string()),
  truncated: z.boolean(),
});

// Compile-time check that `deepDiffSchema` matches `@workspace/session-diff`'s `DeepDiff`.
type AssertExact<A, B> = [A] extends [B]
  ? [B] extends [A]
    ? true
    : never
  : never;
type _DeepDiffSchemaMatchesContract = AssertExact<
  z.infer<typeof deepDiffSchema>,
  DeepDiff
>;
void (undefined as unknown as _DeepDiffSchemaMatchesContract);

/** Response body for `GET /sessions/:id/deep-diff` and MCP `diff_commits` (`deep: true`). */
export const deepDiffResponseSchema = z.discriminatedUnion("status", [
  z.object({
    status: z.literal("ok"),
    fromSaveId: z.number().int(),
    toSaveId: z.number().int(),
    diff: deepDiffSchema,
  }),
  z.object({
    status: z.literal("pruned"),
    fromSaveId: z.number().int(),
    toSaveId: z.number().int(),
    reason: z.string(),
    diff: z.null(),
  }),
  z.object({
    status: z.literal("unavailable"),
    fromSaveId: z.number().int(),
    toSaveId: z.number().int(),
    reason: z.string(),
    diff: z.null(),
  }),
]);

export type DeepDiffResponse = z.infer<typeof deepDiffResponseSchema>;

/**
 * Bounded in-memory LRU cache backed by `Map` insertion order: touching on
 * `get` and `set` keeps the oldest key at the front so eviction is O(1).
 */
export class LruCache<K, V> {
  readonly #entries = new Map<K, V>();
  readonly #capacity: number;

  constructor(capacity: number) {
    this.#capacity = Math.max(1, capacity);
  }

  get(key: K): V | undefined {
    if (!this.#entries.has(key)) return undefined;
    const value = this.#entries.get(key) as V;
    this.#entries.delete(key);
    this.#entries.set(key, value);
    return value;
  }

  set(key: K, value: V): void {
    this.#entries.delete(key);
    this.#entries.set(key, value);
    if (this.#entries.size <= this.#capacity) return;
    const oldest = this.#entries.keys().next().value as K;
    this.#entries.delete(oldest);
  }

  clear(): void {
    this.#entries.clear();
  }

  get size(): number {
    return this.#entries.size;
  }
}

const DEEP_DIFF_CACHE_CAPACITY = 128;
const deepDiffCache = new LruCache<string, DeepDiff>(DEEP_DIFF_CACHE_CAPACITY);

/** Clears the process-wide deep-diff LRU cache (used by tests). */
export function clearDeepDiffCache(): void {
  deepDiffCache.clear();
}

/**
 * The diff of two states of a session, `from` against `to`, across branches.
 * Either reference not belonging to the session answers 404; a save recorded
 * without metadata has nothing to compare and answers 409.
 */
export async function diffStates(
  sessionId: number,
  fromRef: string,
  toRef: string
): Promise<SaveDiffWire> {
  const [from, to, session] = await Promise.all([
    resolveState(sessionId, fromRef),
    resolveState(sessionId, toRef),
    db
      .select({ dawCapabilities: sessions.dawCapabilities })
      .from(sessions)
      .where(eq(sessions.id, sessionId))
      .then((rows) => rows[0]),
  ]);
  if (!from) throw new HTTPException(404, { message: `${fromRef} not found` });
  if (!to) throw new HTTPException(404, { message: `${toRef} not found` });
  if (!from.meta || !to.meta) {
    throw new HTTPException(409, {
      message: "A save with no recorded metadata cannot be compared",
    });
  }

  const diff = diffSave(from.meta, to.meta, session?.dawCapabilities ?? []);
  return {
    ...diff,
    from: from.saveId,
    to: to.saveId,
    readouts: diff.readouts.map((readout) => {
      if (readout.gauge !== "ruler") return readout;
      const { ruler, ...rest } = readout;
      return {
        ...rest,
        min: ruler.min,
        max: ruler.max,
        stops: [...ruler.stops],
        unit: ruler.unit,
      };
    }),
  };
}

async function resolveDeepState(sessionId: number, ref: string) {
  const [kind, rawId] = ref.split(":");
  const id = Number(rawId);
  const fields = {
    saveId: saves.id,
    meta: saves.meta,
    tree: saves.tree,
    raw: saves.raw,
    contentState: saves.contentState,
    unreadable: saves.unreadable,
  };
  const [row] =
    kind === "commit"
      ? await db
          .select(fields)
          .from(commits)
          .innerJoin(saves, eq(saves.id, commits.saveId))
          .where(and(eq(commits.id, id), eq(commits.sessionId, sessionId)))
      : await db
          .select(fields)
          .from(saves)
          .where(and(eq(saves.id, id), eq(saves.sessionId, sessionId)));
  return row ?? null;
}

function isSupportedDaw(daw: string | undefined): daw is Daw {
  return daw !== undefined && (DAWS as readonly string[]).includes(daw);
}

function toDitSetMeta(meta: SaveMeta | null): SetMeta | null {
  if (!meta) return null;
  return {
    tempo: meta.tempo,
    timeSignature: meta.timeSignature,
    rootNote: meta.rootNote,
    scale: meta.scale,
    tracksCount: meta.tracksCount,
    scenesCount: meta.scenesCount,
    dawVersion: meta.dawVersion,
    samplePaths: meta.samplePaths,
    structure: meta.structure,
  };
}

/**
 * The file names of tracked project samples whose object hash changed between
 * `earlier` and `later`, matching `dit_core::diff::replaced_samples`.
 */
function replacedSamples(
  earlier: readonly SampleRef[] | undefined,
  later: readonly SampleRef[] | undefined
): string[] {
  if (!earlier?.length || !later?.length) return [];
  const byRelative = new Map<string, SampleRef>();
  for (const sample of earlier) {
    if (sample.relative && !byRelative.has(sample.relative)) {
      byRelative.set(sample.relative, sample);
    }
  }
  const names: string[] = [];
  const seen = new Set<string>();
  for (const sample of later) {
    if (!sample.relative || !sample.object) continue;
    const held = byRelative.get(sample.relative);
    if (!held || held.object === sample.object) continue;
    const name =
      sample.relative.split(/[\\/]/).filter(Boolean).at(-1) ?? sample.relative;
    if (!seen.has(name)) {
      seen.add(name);
      names.push(name);
    }
  }
  return names;
}

/**
 * Structured deep diff between two states of a session, computed from their
 * stored `Tree` and `LeafKind::Text` objects via `dit.wasm` and cached in a
 * bounded in-memory LRU keyed by `${fromSaveId}:${toSaveId}`.
 */
export async function deepDiffStates(
  sessionId: number,
  fromRef: string,
  toRef: string,
  compute: typeof deepDiffSaves = deepDiffSaves
): Promise<DeepDiffResponse> {
  const [from, to, session] = await Promise.all([
    resolveDeepState(sessionId, fromRef),
    resolveDeepState(sessionId, toRef),
    db
      .select({ daw: sessions.daw })
      .from(sessions)
      .where(eq(sessions.id, sessionId))
      .then((rows) => rows[0]),
  ]);

  if (!from) throw new HTTPException(404, { message: `${fromRef} not found` });
  if (!to) throw new HTTPException(404, { message: `${toRef} not found` });

  if (from.contentState !== "stored" || to.contentState !== "stored") {
    const reason =
      from.contentState === "pruned" || to.contentState === "pruned"
        ? "Save content has been pruned by retention"
        : "Save content is not stored on the hub";
    return {
      status: "pruned",
      fromSaveId: from.saveId,
      toSaveId: to.saveId,
      reason,
      diff: null,
    };
  }

  if (from.unreadable || to.unreadable) {
    return {
      status: "unavailable",
      fromSaveId: from.saveId,
      toSaveId: to.saveId,
      reason: "One or both saves could not be read by dit",
      diff: null,
    };
  }

  if (
    from.raw !== null ||
    to.raw !== null ||
    from.tree === null ||
    to.tree === null
  ) {
    return {
      status: "unavailable",
      fromSaveId: from.saveId,
      toSaveId: to.saveId,
      reason: "One or both saves have no structured tree",
      diff: null,
    };
  }

  const daw = session?.daw;
  if (!isSupportedDaw(daw)) {
    return {
      status: "unavailable",
      fromSaveId: from.saveId,
      toSaveId: to.saveId,
      reason: `Deep diff is not supported for DAW "${daw ?? "unknown"}"`,
      diff: null,
    };
  }

  const cacheKey = `${from.saveId}:${to.saveId}`;
  const cached = deepDiffCache.get(cacheKey);
  if (cached !== undefined) {
    return {
      status: "ok",
      fromSaveId: from.saveId,
      toSaveId: to.saveId,
      diff: cached,
    };
  }

  try {
    const diff = await compute({
      daw,
      fromSaveId: from.saveId,
      fromTree: from.tree,
      fromMeta: toDitSetMeta(from.meta),
      toSaveId: to.saveId,
      toTree: to.tree,
      toMeta: toDitSetMeta(to.meta),
      samplesReplaced: replacedSamples(from.meta?.samples, to.meta?.samples),
    });
    deepDiffCache.set(cacheKey, diff);
    return {
      status: "ok",
      fromSaveId: from.saveId,
      toSaveId: to.saveId,
      diff,
    };
  } catch (error) {
    logger.warn("failed to compute deep diff", {
      sessionId,
      fromSaveId: from.saveId,
      toSaveId: to.saveId,
      ...errorFields(error),
    });
    return {
      status: "unavailable",
      fromSaveId: from.saveId,
      toSaveId: to.saveId,
      reason: "Unable to compute deep diff from stored objects",
      diff: null,
    };
  }
}
