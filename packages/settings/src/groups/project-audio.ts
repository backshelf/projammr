import { z } from "zod";
import { defineGroup, defineSetting, wholeNumber } from "../define.js";
import { optionsOf } from "../options.js";

/**
 * Which file of a duplicate bounce the duplicate audit keeps: the largest, a
 * tie going to a lossless format, or a lossless one, a tie going to the
 * larger. A tie on both goes to the file whose path sorts first.
 */
export const DUPLICATE_KEEPS = ["largest", "lossless"] as const;

export type DuplicateKeep = (typeof DUPLICATE_KEEPS)[number];

/** The bitrates an MP3 conversion may use, as the strings a select control edits. */
export const MP3_KBPS_OPTIONS = [
  "320",
  "256",
  "192",
  "128",
  "96",
  "64",
  "32",
  "16",
] as const;

export const group = defineGroup({
  id: "project-audio",
  section: "project",
  label: "Audio",
  description:
    "What the audio checks warn about, how tempo and key are detected, and how much this project may store.",
  order: 100,
});

export const settings = [
  defineSetting({
    key: "project-audio.auditTooShortSeconds",
    group: "project-audio",
    label: "Too short below",
    description: "A version shorter than this is flagged too short.",
    keywords: ["audit", "short", "duration"],
    scopes: ["project", "instance"],
    schema: z.number().finite().nonnegative().max(3600),
    default: 15,
    control: { kind: "number", min: 0, max: 3600, unit: "s" },
    minRole: "admin",
    audience: "all",
  }),
  defineSetting({
    key: "project-audio.auditNearSilentLufs",
    group: "project-audio",
    label: "Near-silent below",
    description:
      "A version quieter than this integrated loudness is flagged near-silent.",
    keywords: ["audit", "silent", "loudness", "lufs"],
    scopes: ["project", "instance"],
    schema: z.number().finite().min(-120).max(0),
    default: -40,
    control: { kind: "number", min: -120, max: 0, unit: "LUFS" },
    minRole: "admin",
    audience: "all",
  }),
  defineSetting({
    key: "project-audio.auditHotPeakDbtp",
    group: "project-audio",
    label: "Hot peak above",
    description: "A version whose true peak passes this is flagged hot.",
    keywords: ["audit", "hot", "peak", "clipping"],
    scopes: ["project", "instance"],
    schema: z.number().finite().min(-60).max(24),
    default: -1,
    control: { kind: "number", min: -60, max: 24, unit: "dBTP" },
    minRole: "admin",
    audience: "all",
  }),
  defineSetting({
    key: "project-audio.auditLeadSilenceSeconds",
    group: "project-audio",
    label: "Lead silence above",
    description: "Leading silence longer than this is flagged.",
    keywords: ["audit", "silence", "lead", "intro"],
    scopes: ["project", "instance"],
    schema: z.number().finite().nonnegative().max(3600),
    default: 2,
    control: { kind: "number", min: 0, max: 3600, unit: "s" },
    minRole: "admin",
    audience: "all",
  }),
  defineSetting({
    key: "project-audio.auditTailSilenceSeconds",
    group: "project-audio",
    label: "Tail silence above",
    description: "Trailing silence longer than this is flagged.",
    keywords: ["audit", "silence", "tail", "outro"],
    scopes: ["project", "instance"],
    schema: z.number().finite().nonnegative().max(3600),
    default: 3,
    control: { kind: "number", min: 0, max: 3600, unit: "s" },
    minRole: "admin",
    audience: "all",
  }),
  defineSetting({
    key: "project-audio.auditNameMismatch",
    group: "project-audio",
    label: "Name mismatch below",
    description:
      "How unlike the track's title a file name can be before it is flagged as another track's. Higher flags more.",
    keywords: ["audit", "name", "title", "mismatch"],
    scopes: ["project", "instance"],
    schema: z.number().min(0).max(1),
    default: 0.3,
    control: { kind: "number", min: 0, max: 1, step: 0.05 },
    minRole: "admin",
    audience: "all",
  }),
  defineSetting({
    key: "project-audio.tempoKeyCorrection",
    group: "project-audio",
    label: "Tempo/key correction",
    description:
      "Use the track's main set to settle whether a detected tempo is double or half, and whether a key is major or minor.",
    keywords: ["tempo", "key", "correction", "analysis"],
    scopes: ["project", "instance"],
    schema: z.boolean(),
    default: true,
    control: { kind: "toggle" },
    minRole: "admin",
    audience: "all",
  }),
  defineSetting({
    key: "project-audio.tempoKeyCorrectionPercent",
    group: "project-audio",
    label: "Tempo correction margin",
    description:
      "How close to the set's tempo, in percent, a doubled or halved tempo must be to be used.",
    keywords: ["tempo", "correction", "percent", "margin"],
    scopes: ["project", "instance"],
    schema: z.number().min(0).max(100),
    default: 4,
    control: { kind: "number", min: 0, max: 100, unit: "%" },
    minRole: "admin",
    audience: "all",
  }),
  defineSetting({
    key: "project-audio.sameBounceWindowMinutes",
    group: "project-audio",
    label: "Same-bounce window",
    description:
      "Two files written this close together count as one bounce in two formats.",
    keywords: ["duplicate", "bounce", "window"],
    scopes: ["project", "instance"],
    schema: wholeNumber(0, 1440),
    default: 2,
    control: { kind: "duration", unit: "min", min: 0, max: 1440 },
    minRole: "admin",
    audience: "all",
  }),
  defineSetting({
    key: "project-audio.duplicateKeep",
    group: "project-audio",
    label: "Duplicate keeps",
    description:
      "Which file of a duplicate bounce the duplicate audit keeps: the largest, a tie going to a lossless format, or a lossless one, a tie going to the larger. A tie on both goes to the file whose path sorts first.",
    keywords: ["duplicate", "keep", "largest", "lossless"],
    scopes: ["project", "instance"],
    schema: z.enum(DUPLICATE_KEEPS),
    default: "largest",
    control: {
      kind: "select",
      options: optionsOf({ largest: "Largest", lossless: "Lossless" }),
    },
    minRole: "admin",
    audience: "all",
  }),
  defineSetting({
    key: "project-audio.mp3Kbps",
    group: "project-audio",
    label: "MP3 bitrate",
    description: "The quality of an MP3 made here, unless another is chosen.",
    keywords: ["mp3", "bitrate", "kbps", "convert"],
    scopes: ["project", "instance"],
    schema: z.enum(MP3_KBPS_OPTIONS),
    default: "320",
    control: {
      kind: "select",
      options: MP3_KBPS_OPTIONS.map((value) => ({
        value,
        label: `${value} kbps`,
      })),
    },
    minRole: "admin",
    audience: "all",
  }),
  defineSetting({
    key: "project-audio.autoAnalyse",
    group: "project-audio",
    label: "Auto-analyse",
    description:
      "Analyse a version when it is added, and catch up on any that were missed when the server starts.",
    keywords: ["analyse", "auto", "boot", "queue"],
    scopes: ["project", "instance"],
    schema: z.boolean(),
    default: true,
    control: { kind: "toggle" },
    minRole: "admin",
    audience: "all",
  }),
  defineSetting({
    key: "project-audio.storageCapGb",
    group: "project-audio",
    label: "Storage cap",
    description:
      "The most this project may store, in GB. Empty sets none; the instance's own limit still applies.",
    keywords: ["storage", "quota", "cap", "gigabytes"],
    scopes: ["project", "instance"],
    schema: z.number().finite().nonnegative().nullable(),
    default: null,
    control: { kind: "number", min: 0, unit: "GB", placeholder: "No cap" },
    minRole: "owner",
    audience: "all",
  }),
];
