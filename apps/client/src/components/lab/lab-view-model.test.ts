import { DEFAULT_LAB_POLICY, labSettingsFrom } from "@/lib/policies/lab";
import { describe, expect, test } from "bun:test";
import {
  canRetryLab,
  labHasChanges,
  showsPitchSlider,
  showsSpeedSlider,
  unavailableCopy,
} from "./lab-view-model";

describe("lab-view-model", () => {
  test("canRetryLab is true only for retryable unavailable states", () => {
    expect(canRetryLab({ phase: "unavailable", retryable: true })).toBe(true);
    expect(canRetryLab({ phase: "unavailable", retryable: false })).toBe(false);
    expect(canRetryLab({ phase: "preparing", retryable: true })).toBe(false);
    expect(canRetryLab({ phase: "live", retryable: false })).toBe(false);
    expect(canRetryLab({ phase: "off", retryable: false })).toBe(false);
    expect(
      unavailableCopy({ reason: "The file could not be downloaded" })
    ).toBe("The file could not be downloaded");
    expect(unavailableCopy({ reason: null })).toBe(
      "The Lab could not start here"
    );
  });
  test("shows only the sliders that move independently for each time/pitch mode", () => {
    expect([showsSpeedSlider("speed"), showsPitchSlider("speed")]).toEqual([
      true,
      false,
    ]);
    expect([showsSpeedSlider("pitch"), showsPitchSlider("pitch")]).toEqual([
      false,
      true,
    ]);
    expect([showsSpeedSlider("linked"), showsPitchSlider("linked")]).toEqual([
      true,
      false,
    ]);
    expect([
      showsSpeedSlider("independent"),
      showsPitchSlider("independent"),
    ]).toEqual([true, true]);
  });

  test("labHasChanges is false at policy defaults and detects speed, rack, or audition changes", () => {
    const base = labSettingsFrom(DEFAULT_LAB_POLICY);
    expect(labHasChanges(base, DEFAULT_LAB_POLICY)).toBe(false);
    expect(
      labHasChanges({ ...base, mode: "linked", speed: 1.2 }, DEFAULT_LAB_POLICY)
    ).toBe(true);
    expect(
      labHasChanges(
        {
          ...base,
          rack: { ...base.rack, eq: { ...base.rack.eq, on: true } },
        },
        DEFAULT_LAB_POLICY
      )
    ).toBe(true);
    expect(
      labHasChanges(
        {
          ...base,
          auditions: { ...base.auditions, dim: true },
        },
        DEFAULT_LAB_POLICY
      )
    ).toBe(true);
  });
});
