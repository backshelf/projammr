import { z } from "zod";
import { defineGroup, defineSetting } from "../define.js";
import { optionsOf } from "../options.js";

export const group = defineGroup({
  id: "formats",
  section: "personal",
  label: "Formats",
  description: "How dates, times, tempos and keys are written.",
  order: 20,
});

const isLocale = (value: string) => {
  try {
    return Intl.getCanonicalLocales(value).length === 1;
  } catch {
    return false;
  }
};

const isTimeZone = (value: string) => {
  try {
    new Intl.DateTimeFormat("en", { timeZone: value });
    return true;
  } catch {
    return false;
  }
};

/** The days a week can start on, as the week-start setting stores them. */
export const WEEK_STARTS = ["sunday", "monday", "saturday"] as const;

export type WeekStart = (typeof WEEK_STARTS)[number];

export const settings = [
  defineSetting({
    key: "formats.locale",
    group: "formats",
    label: "Language and region",
    common: true,
    description: "How dates and numbers are written.",
    keywords: ["locale", "region", "country", "date format", "numbers"],
    scopes: ["user", "instance"],
    schema: z
      .string()
      .max(35)
      .refine(
        (value) => value === "auto" || isLocale(value),
        "Not a language and region; write one such as en-GB, or auto."
      ),
    default: "auto",
    control: { kind: "custom", component: "locale" },
    audience: "public",
  }),
  defineSetting({
    key: "formats.clock",
    group: "formats",
    label: "Clock",
    common: true,
    description: "14:05, or 2:05 pm.",
    keywords: ["time", "am", "pm", "24 hour", "12 hour"],
    scopes: ["user", "instance"],
    schema: z.enum(["auto", "24h", "12h"]),
    default: "auto",
    control: {
      kind: "select",
      options: optionsOf({
        auto: "By region",
        "24h": "24-hour",
        "12h": "12-hour",
      }),
    },
    audience: "public",
  }),
  defineSetting({
    key: "formats.relativeWording",
    group: "formats",
    label: "Relative times",
    description: "“3 days ago” written out, or shortened to “3d”.",
    keywords: ["ago", "relative", "time"],
    scopes: ["user", "instance"],
    schema: z.enum(["long", "short"]),
    default: "long",
    control: {
      kind: "select",
      options: optionsOf({ long: "3 days ago", short: "3d" }),
    },
    audience: "public",
  }),
  defineSetting({
    key: "formats.weekStart",
    group: "formats",
    label: "Week starts on",
    description: "The first day of a week in calendars and the activity grid.",
    keywords: ["calendar", "monday", "sunday", "heatmap"],
    scopes: ["user", "project", "instance"],
    schema: z.enum(["auto", ...WEEK_STARTS]),
    default: "auto",
    control: {
      kind: "select",
      options: optionsOf({
        auto: "By region",
        sunday: "Sunday",
        monday: "Monday",
        saturday: "Saturday",
      }),
    },
    audience: "public",
  }),
  defineSetting({
    key: "formats.timeZone",
    group: "formats",
    label: "Time zone",
    common: true,
    description: "The zone every date and time is shown in.",
    keywords: ["zone", "timezone", "utc", "clock"],
    scopes: ["user", "project", "instance"],
    schema: z
      .string()
      .min(1)
      .refine(
        (value) => value === "auto" || isTimeZone(value),
        "Not a time zone; write one such as Europe/London, or auto."
      ),
    default: "auto",
    control: { kind: "custom", component: "time-zone" },
    audience: "public",
  }),
  defineSetting({
    key: "formats.playerTime",
    group: "formats",
    label: "Player time",
    description: "The two times shown either side of the player's bar.",
    keywords: ["elapsed", "remaining", "duration", "player"],
    scopes: ["user", "instance"],
    schema: z.enum(["elapsed-remaining", "elapsed-total", "remaining"]),
    default: "elapsed-remaining",
    control: {
      kind: "select",
      options: optionsOf({
        "elapsed-remaining": "Elapsed and remaining",
        "elapsed-total": "Elapsed and total",
        remaining: "Remaining",
      }),
    },
    audience: "public",
  }),
  defineSetting({
    key: "formats.tempoRounding",
    group: "formats",
    label: "Tempo",
    description: "Show a tempo as it was written, or rounded.",
    keywords: ["bpm", "tempo", "decimal", "round"],
    scopes: ["user", "project", "instance"],
    schema: z.enum(["raw", "integer", "one-decimal"]),
    default: "raw",
    control: {
      kind: "select",
      options: optionsOf({
        raw: "As written",
        integer: "Whole numbers",
        "one-decimal": "One decimal",
      }),
    },
    audience: "public",
  }),
  defineSetting({
    key: "formats.tempoSuffix",
    group: "formats",
    label: "BPM after tempos",
    description: "Always write “BPM” after a tempo.",
    keywords: ["bpm", "tempo", "unit"],
    scopes: ["user", "project", "instance"],
    schema: z.boolean(),
    default: false,
    control: { kind: "toggle" },
    audience: "public",
  }),
  defineSetting({
    key: "formats.keyNotation",
    group: "formats",
    label: "Key notation",
    description: "How musical keys are spelled.",
    keywords: ["key", "camelot", "open key", "sharps", "flats"],
    scopes: ["user", "project", "instance"],
    schema: z.enum(["sharps", "flats", "camelot", "openkey"]),
    default: "sharps",
    control: {
      kind: "select",
      options: optionsOf({
        sharps: "Sharps (C♯m)",
        flats: "Flats (D♭m)",
        camelot: "Camelot (12A)",
        openkey: "Open Key (5m)",
      }),
    },
    audience: "public",
  }),
];
