import { describe, expect, it } from "bun:test";
import { resolve } from "../resolve.js";
import { SETTINGS } from "../registry.js";
import { valuesSchema } from "../values.js";
import { isRackDefault, RACK_DEFAULT, settings } from "./lab.js";

const RACK_KEYS: (keyof typeof OWN_VALUES)[] = [
  "lab.speedRange",
  "lab.pitchRange",
  "lab.compressor",
  "lab.reverb",
  "lab.eqPreset",
];

const compressor = {
  on: true,
  thresholdDb: -18,
  ratio: 4,
  attackMs: 10,
  releaseMs: 100,
  makeupDb: 2,
};

const OWN_VALUES = {
  "lab.speedRange": { min: 0.75, max: 1.25 },
  "lab.pitchRange": { min: -3, max: 3 },
  "lab.compressor": compressor,
  "lab.reverb": { on: true, preset: "hall", wet: 0.3, preDelayMs: 20 },
  "lab.eqPreset": {
    on: true,
    bands: [{ kind: "peaking", hz: 1000, gainDb: 2, q: 1 }],
  },
};

describe("lab rack defaults", () => {
  it("recognizes only the exact RACK_DEFAULT sentinel and distinguishes it from null in patches", () => {
    expect(isRackDefault(RACK_DEFAULT)).toBe(true);
    expect(isRackDefault({ rack: false })).toBe(false);
    expect(isRackDefault({ rack: true, on: true })).toBe(false);
    expect(isRackDefault(null)).toBe(false);
    expect(isRackDefault(compressor)).toBe(false);

    const patch = valuesSchema(settings);
    expect(patch.parse({ "lab.compressor": RACK_DEFAULT })).toEqual({
      "lab.compressor": RACK_DEFAULT,
    });
    expect(patch.parse({ "lab.compressor": null })).toEqual({
      "lab.compressor": null,
    });
  });

  it("stores RACK_DEFAULT distinctly so user-level rack default overrides instance values, while clearing inherits them", () => {
    for (const key of RACK_KEYS) {
      const def = SETTINGS[key];
      expect(def.schema.safeParse(RACK_DEFAULT).success, key).toBe(true);
      expect(def.schema.safeParse(null).success, key).toBe(false);
      expect(def.schema.safeParse(OWN_VALUES[key]).success, key).toBe(true);

      expect(
        resolve({
          user: { [key]: RACK_DEFAULT },
          instance: { [key]: OWN_VALUES[key] },
        })[key],
        `${key} user override`
      ).toEqual({ value: RACK_DEFAULT, source: "user" });

      const inherited = resolve({
        user: {},
        instance: { [key]: OWN_VALUES[key] },
      })[key];
      expect(inherited.value, `${key} inherited`).toEqual(OWN_VALUES[key]);
      expect(inherited.source, `${key} inherited`).toBe("instance");
    }
  });

  it("enforces DSP domain bounds and valid enums on persisted Lab presets and ranges", () => {
    expect(
      SETTINGS["lab.speedRange"].schema.safeParse({ min: 0.1, max: 1.5 })
        .success
    ).toBe(false);
    expect(
      SETTINGS["lab.speedRange"].schema.safeParse({ min: 0.5, max: 4 }).success
    ).toBe(false);
    expect(
      SETTINGS["lab.pitchRange"].schema.safeParse({ min: -24, max: 6 }).success
    ).toBe(false);
    expect(
      SETTINGS["lab.pitchRange"].schema.safeParse({ min: -6, max: 18 }).success
    ).toBe(false);

    expect(
      SETTINGS["lab.eqPreset"].schema.safeParse({
        on: true,
        bands: [{ kind: "peaking", hz: 0, gainDb: 0, q: 1 }],
      }).success
    ).toBe(false);
    expect(
      SETTINGS["lab.eqPreset"].schema.safeParse({
        on: true,
        bands: [{ kind: "peaking", hz: 1000, gainDb: 0, q: 0 }],
      }).success
    ).toBe(false);
    expect(
      SETTINGS["lab.eqPreset"].schema.safeParse({
        on: true,
        bands: [{ kind: "peaking", hz: 1000, gainDb: 24, q: 1 }],
      }).success
    ).toBe(false);
    expect(
      SETTINGS["lab.eqPreset"].schema.safeParse({
        on: true,
        bands: [{ kind: "notch", hz: 1000, gainDb: 0, q: 1 }],
      }).success
    ).toBe(false);
    expect(
      SETTINGS["lab.eqPreset"].schema.safeParse({
        on: true,
        bands: Array.from({ length: 9 }, () => ({
          kind: "peaking",
          hz: 1000,
          gainDb: 0,
          q: 1,
        })),
      }).success
    ).toBe(false);

    expect(
      SETTINGS["lab.compressor"].schema.safeParse({
        ...compressor,
        ratio: 0.5,
      }).success
    ).toBe(false);
    expect(
      SETTINGS["lab.compressor"].schema.safeParse({
        ...compressor,
        thresholdDb: 5,
      }).success
    ).toBe(false);

    expect(
      SETTINGS["lab.reverb"].schema.safeParse({
        on: true,
        preset: "cave",
        wet: 0.3,
        preDelayMs: 20,
      }).success
    ).toBe(false);
    expect(
      SETTINGS["lab.reverb"].schema.safeParse({
        on: true,
        preset: "hall",
        wet: 1.5,
        preDelayMs: 20,
      }).success
    ).toBe(false);
  });
});
