import { z } from "zod";
import { defineGroup, defineSetting } from "../define.js";
import { optionsOf } from "../options.js";

export const group = defineGroup({
  id: "lab",
  section: "personal",
  label: "Lab",
  description:
    "What the Lab starts with and how far it goes. Changes made in the Lab stay in this browser.",
  order: 40,
});

/**
 * "The rack's own default" (the Lab's whole range, its own compressor, reverb
 * or EQ) as a stored value. It cannot be `null`: `null` in a settings patch
 * clears the row, which hands the choice back to an instance default. A
 * member who picks the rack default holds this literal instead.
 */
const rackDefault = z.strictObject({ rack: z.literal(true) });

export type RackDefault = z.infer<typeof rackDefault>;

export const RACK_DEFAULT: RackDefault = { rack: true };

/** Whether a Lab setting's value is the rack default rather than a value of its own. */
export const isRackDefault = (value: unknown): value is RackDefault =>
  rackDefault.safeParse(value).success;

/** DSP parameter domain bounds aligned with `@workspace/dsp/params`. */
const SPEED_MIN = 0.5;
const SPEED_MAX = 2;
const PITCH_MIN = -12;
const PITCH_MAX = 12;
const EQ_MAX_BANDS = 8;
const EQ_FILTER_KINDS = new Set([
  "off",
  "peaking",
  "lowShelf",
  "highShelf",
  "lowPass",
  "highPass",
]);
const REVERB_PRESETS = new Set(["booth", "room", "hall", "club"]);

const boundedRange = (min: number, max: number) =>
  z.union([
    rackDefault,
    z
      .object({
        min: z.number().min(min).max(max),
        max: z.number().min(min).max(max),
      })
      .refine(
        ({ min: low, max: high }) => low <= high,
        "The low end is above the high end."
      ),
  ]);

const speedRange = boundedRange(SPEED_MIN, SPEED_MAX);
const pitchRange = boundedRange(PITCH_MIN, PITCH_MAX);

/**
 * The rack parts a fresh browser's Lab starts with, validated against the
 * chain's DSP parameter bounds (`@workspace/dsp/params`). The rack default is
 * the rack's own.
 */
const compressor = z.union([
  rackDefault,
  z.object({
    on: z.boolean(),
    thresholdDb: z.number().min(-60).max(0),
    ratio: z.number().min(1).max(20),
    attackMs: z.number().min(0.1).max(200),
    releaseMs: z.number().min(5).max(2000),
    makeupDb: z.number().min(0).max(24),
  }),
]);

const reverb = z.union([
  rackDefault,
  z.object({
    on: z.boolean(),
    preset: z
      .string()
      .min(1)
      .refine((value) => REVERB_PRESETS.has(value), "Unknown reverb preset."),
    wet: z.number().min(0).max(1),
    preDelayMs: z.number().min(0).max(100),
  }),
]);

const eq = z.union([
  rackDefault,
  z.object({
    on: z.boolean(),
    bands: z
      .array(
        z.object({
          kind: z
            .string()
            .min(1)
            .refine(
              (value) => EQ_FILTER_KINDS.has(value),
              "Unknown EQ filter kind."
            ),
          hz: z.number().min(20).max(20000),
          gainDb: z.number().min(-18).max(18),
          q: z.number().min(0.1).max(10),
        })
      )
      .max(EQ_MAX_BANDS),
  }),
]);

export const settings = [
  defineSetting({
    key: "lab.timePitchMode",
    group: "lab",
    label: "Speed and pitch",
    description: "How the Lab's speed and pitch controls move together.",
    keywords: ["tempo", "pitch", "time stretch", "varispeed"],
    scopes: ["user", "instance"],
    schema: z.enum(["speed", "pitch", "linked", "independent"]),
    default: "speed",
    control: {
      kind: "select",
      options: optionsOf({
        speed: "Speed only",
        pitch: "Pitch only",
        linked: "Linked, like tape",
        independent: "Independent",
      }),
    },
    audience: "all",
  }),
  defineSetting({
    key: "lab.speedRange",
    group: "lab",
    label: "Speed range",
    description: "Where the speed control stops either way.",
    keywords: ["tempo", "slow", "fast"],
    scopes: ["user", "instance"],
    schema: speedRange,
    default: RACK_DEFAULT,
    control: { kind: "custom", component: "lab-speed-range" },
    audience: "all",
  }),
  defineSetting({
    key: "lab.pitchRange",
    group: "lab",
    label: "Pitch range",
    description: "Where the pitch control stops either way, in semitones.",
    keywords: ["semitones", "transpose"],
    scopes: ["user", "instance"],
    schema: pitchRange,
    default: RACK_DEFAULT,
    control: { kind: "custom", component: "lab-pitch-range" },
    audience: "all",
  }),
  defineSetting({
    key: "lab.rememberAuditions",
    group: "lab",
    label: "Remember auditions",
    description:
      "Width, crossfeed, polarity, normalise and match EQ survive a reload. Solos, dim and device curves never do.",
    keywords: ["reload", "auditions", "remember"],
    scopes: ["user", "instance"],
    schema: z.boolean(),
    default: true,
    control: { kind: "toggle" },
    audience: "all",
  }),
  defineSetting({
    key: "lab.keepEngaged",
    group: "lab",
    label: "Stay engaged",
    description:
      "Once the Lab is engaged it stays engaged until the page closes.",
    keywords: ["engage", "release", "bypass"],
    scopes: ["user", "instance"],
    schema: z.boolean(),
    default: false,
    control: { kind: "toggle" },
    audience: "all",
  }),
  defineSetting({
    key: "lab.releaseDelay",
    group: "lab",
    label: "Release after",
    description:
      "How long the Lab stays engaged after its last change goes back to neutral.",
    keywords: ["release", "bypass", "delay"],
    scopes: ["user", "instance"],
    schema: z.number().int().min(0).max(60),
    default: 2,
    control: { kind: "duration", unit: "s", min: 0, max: 60 },
    audience: "all",
  }),
  defineSetting({
    key: "lab.normaliseTarget",
    group: "lab",
    label: "Normalise to",
    description: "The loudness Normalise brings a version to.",
    keywords: ["lufs", "loudness", "normalise", "level"],
    scopes: ["user", "project", "instance"],
    schema: z.number().min(-30).max(0),
    default: -14,
    control: { kind: "slider", min: -24, max: -6, step: 1, unit: "LUFS" },
    audience: "all",
  }),
  defineSetting({
    key: "lab.compressor",
    group: "lab",
    label: "Compressor",
    description: "The compressor a fresh browser's rack starts with.",
    keywords: ["comp", "dynamics", "rack"],
    scopes: ["user", "instance"],
    schema: compressor,
    default: RACK_DEFAULT,
    control: { kind: "custom", component: "lab-compressor" },
    audience: "all",
  }),
  defineSetting({
    key: "lab.reverb",
    group: "lab",
    label: "Reverb",
    description: "The reverb a fresh browser's rack starts with.",
    keywords: ["verb", "room", "space", "rack"],
    scopes: ["user", "instance"],
    schema: reverb,
    default: RACK_DEFAULT,
    control: { kind: "custom", component: "lab-reverb" },
    audience: "all",
  }),
  defineSetting({
    key: "lab.eqPreset",
    group: "lab",
    label: "EQ",
    description: "The EQ a fresh browser's rack starts with.",
    keywords: ["equaliser", "bands", "filter", "rack"],
    scopes: ["user", "instance"],
    schema: eq,
    default: RACK_DEFAULT,
    control: { kind: "custom", component: "lab-eq" },
    audience: "all",
  }),
  defineSetting({
    key: "lab.bounceFormat",
    group: "lab",
    label: "Bounce format",
    description: "What a bounce is written as.",
    keywords: ["export", "flac", "render", "file"],
    scopes: ["user", "instance"],
    schema: z.enum(["flac-24"]),
    default: "flac-24",
    control: {
      kind: "select",
      options: optionsOf({ "flac-24": "FLAC, 24-bit" }),
    },
    audience: "all",
  }),
  defineSetting({
    key: "lab.bounceNameTemplate",
    group: "lab",
    label: "Bounce file name",
    description:
      "{title} is the track's, {version} the version, {settings} what the Lab changed, and {details} the last two in brackets.",
    keywords: ["file name", "export", "template"],
    scopes: ["user", "instance"],
    schema: z.string().trim().min(1).max(200),
    default: "{title} — Lab bounce{details}",
    control: { kind: "text" },
    audience: "all",
  }),
];
