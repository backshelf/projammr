import { pluralizeCount } from "./format.js";

/** Change status for any deep-diff entity. */
export type DeepChangeStatus = "added" | "removed" | "changed";

/** Top-level structured deep diff between two DAW saves. */
export type DeepDiff = {
  tracks: DeepTrackDiff[];
  sections: DeepSectionDiff[];
  samplesReplaced: string[];
  truncated: boolean;
};

/** Deep changes on a single track. */
export type DeepTrackDiff = {
  id: number | null;
  name: string;
  previousName?: string | null;
  kind: "audio" | "midi" | "return" | "group" | "master" | "other";
  status: DeepChangeStatus;
  groupPath?: string[];
  mixer?: DeepMixerDiff | null;
  routing?: DeepRoutingDiff | null;
  frozen?: { from: boolean | null; to: boolean | null } | null;
  devices: DeepDeviceDiff[];
  clips: DeepClipDiff[];
  automation: DeepAutomationDiff[];
};

/** Mixer changes on a track or section. */
export type DeepMixerDiff = {
  volumeDb?: { from: number | null; to: number | null } | null;
  pan?: { from: number | null; to: number | null } | null;
  panDisplay?: { from: string | null; to: string | null } | null;
  muted?: { from: boolean | null; to: boolean | null } | null;
  sends: DeepSendDiff[];
};

/** Send level change targeting a return track. */
export type DeepSendDiff = {
  target: string;
  fromDb: number | null;
  toDb: number | null;
};

/** Track input/output routing changes. */
export type DeepRoutingDiff = {
  input?: { from: string | null; to: string | null } | null;
  output?: { from: string | null; to: string | null } | null;
};

/** A single device parameter value change. */
export type DeepDeviceParamDiff = {
  name: string;
  from: string | null;
  to: string | null;
};

/** Device chain change on a track or section. */
export type DeepDeviceDiff = {
  name: string;
  tag: string;
  status: DeepChangeStatus;
  isPlugin: boolean;
  bypassed?: { from: boolean | null; to: boolean | null } | null;
  params: DeepDeviceParamDiff[];
  moreParamsCount?: number;
  blobChanged: boolean;
  rackChanged: boolean;
};

/** Musical summary of MIDI note content before and after a change. */
export type DeepMidiSummary = {
  noteCountBefore: number;
  noteCountAfter: number;
  minKey: number | null;
  maxKey: number | null;
  minKeyName?: string | null;
  maxKeyName?: string | null;
  maxPolyphony: number;
};

/** Audio or MIDI clip change on a track. */
export type DeepClipDiff = {
  kind: "audio" | "midi";
  name: string;
  status: DeepChangeStatus;
  sampleName?: string | null;
  barRange?: [number, number] | null;
  locator?: string | null;
  disabled?: { from: boolean | null; to: boolean | null } | null;
  contentChanged: boolean;
  midiSummary?: DeepMidiSummary | null;
};

/** Automation envelope change on a track or section. */
export type DeepAutomationDiff = {
  target: string;
  status: DeepChangeStatus;
};

/** Deep changes on a non-track set section (such as Master/Main or transport). */
export type DeepSectionDiff = {
  tag: string;
  displayName?: string | null;
  status: DeepChangeStatus;
  mixer?: DeepMixerDiff | null;
  devices: DeepDeviceDiff[];
  automation: DeepAutomationDiff[];
  details: string[];
};

const CHANGE_STATUSES = new Set<DeepChangeStatus>([
  "added",
  "removed",
  "changed",
]);

const TRACK_KINDS = new Set<DeepTrackDiff["kind"]>([
  "audio",
  "midi",
  "return",
  "group",
  "master",
  "other",
]);

const CLIP_KINDS = new Set<DeepClipDiff["kind"]>(["audio", "midi"]);

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const isFiniteNumber = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value);

const isString = (value: unknown): value is string => typeof value === "string";

const isBoolean = (value: unknown): value is boolean =>
  typeof value === "boolean";

const isChangeStatus = (value: unknown): value is DeepChangeStatus =>
  isString(value) && CHANGE_STATUSES.has(value as DeepChangeStatus);

const isTrackKind = (value: unknown): value is DeepTrackDiff["kind"] =>
  isString(value) && TRACK_KINDS.has(value as DeepTrackDiff["kind"]);

const isClipKind = (value: unknown): value is DeepClipDiff["kind"] =>
  isString(value) && CLIP_KINDS.has(value as DeepClipDiff["kind"]);

const isNullable = <T>(
  value: unknown,
  check: (item: unknown) => item is T
): value is T | null => value === null || check(value);

const isOptionalNullable = <T>(
  value: unknown,
  check: (item: unknown) => item is T
): value is T | null | undefined =>
  value === undefined || isNullable(value, check);

const isTransition = <T>(
  value: unknown,
  check: (item: unknown) => item is T
): value is { from: T | null; to: T | null } =>
  isRecord(value) &&
  isNullable(value.from, check) &&
  isNullable(value.to, check);

const isOptionalTransition = <T>(
  value: unknown,
  check: (item: unknown) => item is T
): value is { from: T | null; to: T | null } | null | undefined =>
  value === undefined || value === null || isTransition(value, check);

const isStringArray = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every(isString);

const isDeepSendDiff = (value: unknown): value is DeepSendDiff =>
  isRecord(value) &&
  isString(value.target) &&
  isNullable(value.fromDb, isFiniteNumber) &&
  isNullable(value.toDb, isFiniteNumber);

const isDeepMixerDiff = (value: unknown): value is DeepMixerDiff =>
  isRecord(value) &&
  isOptionalTransition(value.volumeDb, isFiniteNumber) &&
  isOptionalTransition(value.pan, isFiniteNumber) &&
  isOptionalTransition(value.panDisplay, isString) &&
  isOptionalTransition(value.muted, isBoolean) &&
  Array.isArray(value.sends) &&
  value.sends.every(isDeepSendDiff);

const isDeepRoutingDiff = (value: unknown): value is DeepRoutingDiff =>
  isRecord(value) &&
  isOptionalTransition(value.input, isString) &&
  isOptionalTransition(value.output, isString);

const isDeepDeviceParamDiff = (value: unknown): value is DeepDeviceParamDiff =>
  isRecord(value) &&
  isString(value.name) &&
  isNullable(value.from, isString) &&
  isNullable(value.to, isString);

const isDeepDeviceDiff = (value: unknown): value is DeepDeviceDiff =>
  isRecord(value) &&
  isString(value.name) &&
  isString(value.tag) &&
  isChangeStatus(value.status) &&
  isBoolean(value.isPlugin) &&
  isOptionalTransition(value.bypassed, isBoolean) &&
  Array.isArray(value.params) &&
  value.params.every(isDeepDeviceParamDiff) &&
  (value.moreParamsCount === undefined ||
    (isFiniteNumber(value.moreParamsCount) && value.moreParamsCount >= 0)) &&
  isBoolean(value.blobChanged) &&
  isBoolean(value.rackChanged);

const isDeepMidiSummary = (value: unknown): value is DeepMidiSummary =>
  isRecord(value) &&
  isFiniteNumber(value.noteCountBefore) &&
  value.noteCountBefore >= 0 &&
  isFiniteNumber(value.noteCountAfter) &&
  value.noteCountAfter >= 0 &&
  isNullable(value.minKey, isFiniteNumber) &&
  isNullable(value.maxKey, isFiniteNumber) &&
  isOptionalNullable(value.minKeyName, isString) &&
  isOptionalNullable(value.maxKeyName, isString) &&
  isFiniteNumber(value.maxPolyphony) &&
  value.maxPolyphony >= 0;

const isBarRange = (value: unknown): value is [number, number] =>
  Array.isArray(value) &&
  value.length === 2 &&
  isFiniteNumber(value[0]) &&
  isFiniteNumber(value[1]);

const isDeepClipDiff = (value: unknown): value is DeepClipDiff =>
  isRecord(value) &&
  isClipKind(value.kind) &&
  isString(value.name) &&
  isChangeStatus(value.status) &&
  isOptionalNullable(value.sampleName, isString) &&
  isOptionalNullable(value.barRange, isBarRange) &&
  isOptionalNullable(value.locator, isString) &&
  isOptionalTransition(value.disabled, isBoolean) &&
  isBoolean(value.contentChanged) &&
  isOptionalNullable(value.midiSummary, isDeepMidiSummary);

const isDeepAutomationDiff = (value: unknown): value is DeepAutomationDiff =>
  isRecord(value) && isString(value.target) && isChangeStatus(value.status);

const isDeepTrackDiff = (value: unknown): value is DeepTrackDiff =>
  isRecord(value) &&
  isNullable(value.id, isFiniteNumber) &&
  isString(value.name) &&
  isOptionalNullable(value.previousName, isString) &&
  isTrackKind(value.kind) &&
  isChangeStatus(value.status) &&
  (value.groupPath === undefined || isStringArray(value.groupPath)) &&
  isOptionalNullable(value.mixer, isDeepMixerDiff) &&
  isOptionalNullable(value.routing, isDeepRoutingDiff) &&
  isOptionalTransition(value.frozen, isBoolean) &&
  Array.isArray(value.devices) &&
  value.devices.every(isDeepDeviceDiff) &&
  Array.isArray(value.clips) &&
  value.clips.every(isDeepClipDiff) &&
  Array.isArray(value.automation) &&
  value.automation.every(isDeepAutomationDiff);

const isDeepSectionDiff = (value: unknown): value is DeepSectionDiff =>
  isRecord(value) &&
  isString(value.tag) &&
  isOptionalNullable(value.displayName, isString) &&
  isChangeStatus(value.status) &&
  isOptionalNullable(value.mixer, isDeepMixerDiff) &&
  Array.isArray(value.devices) &&
  value.devices.every(isDeepDeviceDiff) &&
  Array.isArray(value.automation) &&
  value.automation.every(isDeepAutomationDiff) &&
  isStringArray(value.details);

/** Runtime type guard verifying an unknown value conforms to the `DeepDiff` schema. */
export function isDeepDiff(value: unknown): value is DeepDiff {
  return (
    isRecord(value) &&
    Array.isArray(value.tracks) &&
    value.tracks.every(isDeepTrackDiff) &&
    Array.isArray(value.sections) &&
    value.sections.every(isDeepSectionDiff) &&
    isStringArray(value.samplesReplaced) &&
    isBoolean(value.truncated)
  );
}

/** Parses a JSON string or validates an unknown value as a `DeepDiff`, returning `null` if invalid. */
export function parseDeepDiff(input: unknown): DeepDiff | null {
  if (typeof input === "string") {
    try {
      const parsed: unknown = JSON.parse(input);
      return isDeepDiff(parsed) ? parsed : null;
    } catch {
      return null;
    }
  }
  return isDeepDiff(input) ? input : null;
}

/**
 * Formats a dB figure (`null` or `-Infinity` as `"-∞ dB"`, unity as `"0.0 dB"`,
 * positive with `+`, negative with `-`).
 */
export function formatDb(db: number | null): string {
  if (db === null || Number.isNaN(db) || db === -Infinity) return "-∞ dB";
  if (db === Infinity) return "+∞ dB";
  if (Math.abs(db) < 0.05) return "0.0 dB";
  return db > 0 ? `+${db.toFixed(1)} dB` : `-${Math.abs(db).toFixed(1)} dB`;
}

/** Formats a dB level change as `"from → to"`. */
export function formatDbTransition(
  from: number | null,
  to: number | null
): string {
  return `${formatDb(from)} → ${formatDb(to)}`;
}

function formatNormalizedPan(pan: number | null): string {
  if (pan === null || !Number.isFinite(pan)) return "—";
  const clamped = Math.max(-1, Math.min(1, pan));
  const pct = Math.round(clamped * 100);
  if (pct === 0) return "C";
  return pct < 0 ? `${-pct}% L` : `${pct}% R`;
}

/**
 * Formats a mixer pan change as `"from → to"`, using the DAW-supplied
 * `panDisplay` labels when present and falling back to a generic normalized
 * percentage (`100% L..C..100% R`) when only numeric `pan` (`-1..1`) is carried.
 */
export function formatPanTransition(
  mixer: Pick<DeepMixerDiff, "pan" | "panDisplay">
): string {
  if (mixer.panDisplay != null) {
    return `${mixer.panDisplay.from ?? "—"} → ${mixer.panDisplay.to ?? "—"}`;
  }
  if (mixer.pan != null) {
    return `${formatNormalizedPan(mixer.pan.from)} → ${formatNormalizedPan(mixer.pan.to)}`;
  }
  return "— → —";
}

/**
 * Formats a MIDI clip summary into a concise musical readout: note delta
 * (`+4 notes` / `-2 notes`), texture (`chords`, `monophonic bassline`, or
 * `monophonic line`), and DAW-supplied pitch range (`C2–G4`).
 */
export function formatMidiSummary(
  summary: DeepMidiSummary,
  status?: DeepChangeStatus
): string {
  const parts: string[] = [];

  if (status === "added") {
    if (summary.noteCountAfter > 0) {
      parts.push(pluralizeCount(summary.noteCountAfter, "note"));
    }
  } else if (status === "removed") {
    if (summary.noteCountBefore > 0) {
      parts.push(`-${pluralizeCount(summary.noteCountBefore, "note")}`);
    }
  } else {
    const delta = summary.noteCountAfter - summary.noteCountBefore;
    if (delta > 0) {
      parts.push(`+${pluralizeCount(delta, "note")}`);
    } else if (delta < 0) {
      parts.push(`-${pluralizeCount(-delta, "note")}`);
    } else if (summary.noteCountAfter > 0) {
      parts.push(pluralizeCount(summary.noteCountAfter, "note"));
    }
  }

  const activeNotes =
    status === "removed" ? summary.noteCountBefore : summary.noteCountAfter;

  if (activeNotes > 0) {
    if (summary.maxPolyphony >= 3) {
      parts.push("chords");
    } else if (
      summary.maxPolyphony === 1 &&
      summary.maxKey !== null &&
      summary.maxKey <= 52
    ) {
      parts.push("monophonic bassline");
    } else if (summary.maxPolyphony === 1) {
      parts.push("monophonic line");
    }

    const minLabel = summary.minKeyName?.trim() || null;
    const maxLabel = summary.maxKeyName?.trim() || null;
    if (minLabel && maxLabel) {
      const reversed =
        summary.minKey !== null &&
        summary.maxKey !== null &&
        summary.minKey > summary.maxKey;
      const lo = reversed ? maxLabel : minLabel;
      const hi = reversed ? minLabel : maxLabel;
      parts.push(lo === hi ? lo : `${lo}–${hi}`);
    } else if (minLabel) {
      parts.push(minLabel);
    } else if (maxLabel) {
      parts.push(maxLabel);
    }
  }

  return parts.join(" · ");
}

/**
 * Returns the DAW-supplied section display label when present, falling back
 * to splitting a CamelCase or delimited tag into sentence case.
 */
export function formatSectionLabel(
  section: Pick<DeepSectionDiff, "tag" | "displayName">
): string {
  const explicit = section.displayName?.trim();
  if (explicit) return explicit;
  const spaced = section.tag
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/[_-]+/g, " ")
    .trim();
  if (!spaced) return "Section";
  return spaced.charAt(0).toUpperCase() + spaced.slice(1).toLowerCase();
}

function formatBarNumber(value: number): string {
  if (Math.abs(value - Math.round(value)) < 1e-6) {
    return String(Math.round(value));
  }
  return value.toFixed(2).replace(/\.?0+$/, "");
}

/**
 * Formats a clip's arrangement bar range and optional locator into a concise
 * label such as `"bars 9–17 · Chorus"`, `"bar 4 · Drop"`, or `"Chorus"`.
 */
export function formatBarRange(
  range: [number, number] | null,
  locator?: string | null
): string {
  const parts: string[] = [];

  if (range !== null && isFiniteNumber(range[0]) && isFiniteNumber(range[1])) {
    const start = Math.min(range[0], range[1]);
    const end = Math.max(range[0], range[1]);
    const startText = formatBarNumber(start);
    const endText = formatBarNumber(end);
    parts.push(
      startText === endText
        ? `bar ${startText}`
        : `bars ${startText}–${endText}`
    );
  }

  const trimmedLocator = locator?.trim();
  if (trimmedLocator) {
    parts.push(trimmedLocator);
  }

  return parts.join(" · ");
}

/** Formats an automation envelope change as `"Volume (added)"` or `"Auto Filter Frequency (edited)"`. */
export function formatAutomationLabel(item: DeepAutomationDiff): string {
  const target = item.target.trim() || "Automation";
  const action =
    item.status === "added"
      ? "added"
      : item.status === "removed"
        ? "removed"
        : "edited";
  return `${target} (${action})`;
}

/** Badge categories shown on a collapsed track disclosure header. */
export type TrackDeepDiffBadgeKind =
  "mixer" | "routing" | "frozen" | "devices" | "clips" | "automation";

/** One concise count/badge for a collapsed track disclosure header. */
export type TrackDeepDiffBadge = {
  kind: TrackDeepDiffBadgeKind;
  count: number;
  label: string;
};

/** Aggregated counts and badges describing a track's expandable deep details. */
export type TrackDeepDiffSummary = {
  /** Total number of deep detail items on this track. */
  total: number;
  counts: {
    mixer: number;
    routing: number;
    frozen: number;
    devices: number;
    clips: number;
    automation: number;
  };
  /** Non-zero category badges in display order. */
  badges: TrackDeepDiffBadge[];
  /** Concise middle-dot-separated summary label for collapsed headers. */
  label: string;
};

function countMixerChanges(mixer: DeepMixerDiff | null | undefined): number {
  if (!mixer) return 0;
  return (
    (mixer.volumeDb != null ? 1 : 0) +
    (mixer.pan != null || mixer.panDisplay != null ? 1 : 0) +
    (mixer.muted != null ? 1 : 0) +
    mixer.sends.length
  );
}

function countRoutingChanges(
  routing: DeepRoutingDiff | null | undefined
): number {
  if (!routing) return 0;
  return (routing.input != null ? 1 : 0) + (routing.output != null ? 1 : 0);
}

function singleMixerLabel(mixer: DeepMixerDiff): string {
  if (mixer.volumeDb != null) return "volume";
  if (mixer.pan != null || mixer.panDisplay != null) return "pan";
  if (mixer.muted != null) {
    if (mixer.muted.to === true) return "muted";
    if (mixer.muted.to === false) return "unmuted";
    return "mute";
  }
  return pluralizeCount(mixer.sends.length, "send");
}

/**
 * Summarizes a track's deep changes into category counts, ordered disclosure
 * badges, and a single-line header label.
 */
export function summarizeTrackDeepDiff(
  track: DeepTrackDiff
): TrackDeepDiffSummary {
  const mixer = countMixerChanges(track.mixer);
  const routing = countRoutingChanges(track.routing);
  const frozen = track.frozen != null ? 1 : 0;
  const devices = track.devices.length;
  const clips = track.clips.length;
  const automation = track.automation.length;

  const badges: TrackDeepDiffBadge[] = [];

  if (mixer > 0 && track.mixer) {
    badges.push({
      kind: "mixer",
      count: mixer,
      label: mixer === 1 ? singleMixerLabel(track.mixer) : "mixer",
    });
  }
  if (routing > 0) {
    badges.push({ kind: "routing", count: routing, label: "routing" });
  }
  if (frozen > 0) {
    const label =
      track.frozen?.to === true
        ? "frozen"
        : track.frozen?.to === false
          ? "unfrozen"
          : "freeze";
    badges.push({ kind: "frozen", count: frozen, label });
  }
  if (devices > 0) {
    badges.push({
      kind: "devices",
      count: devices,
      label: pluralizeCount(devices, "device"),
    });
  }
  if (clips > 0) {
    badges.push({
      kind: "clips",
      count: clips,
      label: pluralizeCount(clips, "clip"),
    });
  }
  if (automation > 0) {
    badges.push({
      kind: "automation",
      count: automation,
      label: pluralizeCount(automation, "automation lane"),
    });
  }

  return {
    total: mixer + routing + frozen + devices + clips + automation,
    counts: { mixer, routing, frozen, devices, clips, automation },
    badges,
    label: badges.map((badge) => badge.label).join(" · "),
  };
}

/** Whether a track carries expandable deep details (mixer, routing, freeze, devices, clips, or automation). */
export function hasDeepTrackDetails(track: DeepTrackDiff): boolean {
  return summarizeTrackDeepDiff(track).total > 0;
}

/** Normalizes a track name for fallback lookup when DAW track IDs are absent. */
export function normalizeTrackName(name: string): string {
  return name.trim().toLowerCase().replace(/\s+/g, " ");
}

/** Descriptor matching `TrackRow`, `SessionTrack`, or any track reference for deep-diff lookup. */
export type DeepTrackLookupQuery = {
  id?: number | null;
  name: string;
  kind?: DeepTrackDiff["kind"];
  was?: string | null;
  previousName?: string | null;
  status?: DeepChangeStatus | "same" | "renamed";
  /** 0-based index among duplicate tracks sharing the same name when IDs are absent. */
  occurrence?: number;
};

/** Lookup index mapping rendered tracks to their `DeepTrackDiff` by DAW id or normalized name. */
export type DeepDiffTrackIndex = {
  /** Direct lookup by DAW track id. */
  byId: ReadonlyMap<number, DeepTrackDiff>;
  /** Direct lookup by normalized track name (first matching entry). */
  byName: ReadonlyMap<string, DeepTrackDiff>;
  /**
   * Resolves a rendered track to its `DeepTrackDiff`: prefers exact DAW `id`
   * match and falls back to normalized `name` (or previous name), never pairing
   * two tracks that carry distinct explicit DAW ids.
   */
  get: (
    query: DeepTrackLookupQuery | string | number
  ) => DeepTrackDiff | undefined;
};

function compatibleIds(
  queryId: number | null | undefined,
  candidateId: number | null
): boolean {
  return queryId == null || candidateId == null || queryId === candidateId;
}

function normalizeQueryStatus(
  status: DeepTrackLookupQuery["status"]
): DeepChangeStatus | undefined {
  if (status === "added" || status === "removed" || status === "changed") {
    return status;
  }
  if (status === "renamed") return "changed";
  return undefined;
}

function pickBestCandidate(
  candidates: readonly DeepTrackDiff[] | undefined,
  query: DeepTrackLookupQuery
): DeepTrackDiff | undefined {
  if (!candidates || candidates.length === 0) return undefined;
  const compatible = candidates.filter((candidate) =>
    compatibleIds(query.id, candidate.id)
  );
  if (compatible.length === 0) return undefined;
  if (compatible.length === 1) return compatible[0];

  const normalizedName = normalizeTrackName(query.name);
  const expectedStatus = normalizeQueryStatus(query.status);

  let bestScore = -1;
  let tied: DeepTrackDiff[] = [];
  for (const candidate of compatible) {
    let score = 0;
    if (query.kind && candidate.kind === query.kind) score += 4;
    if (expectedStatus && candidate.status === expectedStatus) score += 2;
    if (normalizeTrackName(candidate.name) === normalizedName) score += 1;
    if (score > bestScore) {
      bestScore = score;
      tied = [candidate];
    } else if (score === bestScore) {
      tied.push(candidate);
    }
  }
  if (query.occurrence != null && query.occurrence >= 0) {
    return tied[query.occurrence] ?? tied[tied.length - 1];
  }
  return tied[0];
}

/**
 * Indexes a `DeepDiff`'s tracks by DAW `id` and normalized `name` (plus
 * `previousName` fallback) so UI surfaces such as `StructureOutline` and the
 * desktop Set screen can attach deep-diff disclosures to rendered tracks.
 */
export function indexDeepDiffByTrack(diff: DeepDiff): DeepDiffTrackIndex {
  const byId = new Map<number, DeepTrackDiff>();
  const idBuckets = new Map<number, DeepTrackDiff[]>();
  const byName = new Map<string, DeepTrackDiff>();
  const nameBuckets = new Map<string, DeepTrackDiff[]>();
  const prevNameBuckets = new Map<string, DeepTrackDiff[]>();

  const pushBucket = <K>(
    map: Map<K, DeepTrackDiff[]>,
    key: K,
    track: DeepTrackDiff
  ) => {
    const list = map.get(key);
    if (list) list.push(track);
    else map.set(key, [track]);
  };

  for (const track of diff.tracks) {
    if (track.id !== null) {
      if (!byId.has(track.id)) byId.set(track.id, track);
      pushBucket(idBuckets, track.id, track);
    }

    const normName = normalizeTrackName(track.name);
    if (normName) {
      if (!byName.has(normName)) byName.set(normName, track);
      pushBucket(nameBuckets, normName, track);
    }

    if (track.previousName) {
      const normPrev = normalizeTrackName(track.previousName);
      if (normPrev) pushBucket(prevNameBuckets, normPrev, track);
    }
  }

  const get = (
    query: DeepTrackLookupQuery | string | number
  ): DeepTrackDiff | undefined => {
    if (typeof query === "number") {
      return byId.get(query);
    }
    if (typeof query === "string") {
      const norm = normalizeTrackName(query);
      if (!norm) return undefined;
      return byName.get(norm) ?? prevNameBuckets.get(norm)?.[0];
    }

    if (query.id != null) {
      const byIdMatch = pickBestCandidate(idBuckets.get(query.id), query);
      if (byIdMatch) return byIdMatch;
    }

    const normName = normalizeTrackName(query.name);
    if (normName) {
      const nameMatch = pickBestCandidate(nameBuckets.get(normName), query);
      if (nameMatch) return nameMatch;

      const prevFromName = pickBestCandidate(
        prevNameBuckets.get(normName),
        query
      );
      if (prevFromName) return prevFromName;
    }

    const formerName = query.was ?? query.previousName;
    if (formerName) {
      const normFormer = normalizeTrackName(formerName);
      if (normFormer) {
        const prevMatch = pickBestCandidate(
          prevNameBuckets.get(normFormer),
          query
        );
        if (prevMatch) return prevMatch;

        const formerAsName = pickBestCandidate(
          nameBuckets.get(normFormer),
          query
        );
        if (formerAsName) return formerAsName;
      }
    }

    return undefined;
  };

  return { byId, byName, get };
}

/** Category breakdown of all changes recorded in a `DeepDiff`. */
export type DeepChangeCounts = {
  /** Total change count across tracks, sections, and replaced samples. */
  total: number;
  tracks: number;
  sections: number;
  samplesReplaced: number;
  mixer: number;
  routing: number;
  frozen: number;
  devices: number;
  clips: number;
  automation: number;
  sectionDetails: number;
};

/** Counts deep changes across all tracks, sections, and replaced samples in a `DeepDiff`. */
export function countDeepChanges(diff: DeepDiff): DeepChangeCounts {
  let mixer = 0;
  let routing = 0;
  let frozen = 0;
  let devices = 0;
  let clips = 0;
  let automation = 0;
  let sectionDetails = 0;
  let total = 0;

  for (const track of diff.tracks) {
    const summary = summarizeTrackDeepDiff(track);
    mixer += summary.counts.mixer;
    routing += summary.counts.routing;
    frozen += summary.counts.frozen;
    devices += summary.counts.devices;
    clips += summary.counts.clips;
    automation += summary.counts.automation;
    total += Math.max(1, summary.total);
  }

  for (const section of diff.sections) {
    const sectionMixer = countMixerChanges(section.mixer);
    const sectionDevices = section.devices.length;
    const sectionAutomation = section.automation.length;
    const details = section.details.length;

    mixer += sectionMixer;
    devices += sectionDevices;
    automation += sectionAutomation;
    sectionDetails += details;
    total += Math.max(
      1,
      sectionMixer + sectionDevices + sectionAutomation + details
    );
  }

  const samplesReplaced = diff.samplesReplaced.length;
  total += samplesReplaced;

  return {
    total,
    tracks: diff.tracks.length,
    sections: diff.sections.length,
    samplesReplaced,
    mixer,
    routing,
    frozen,
    devices,
    clips,
    automation,
    sectionDetails,
  };
}
