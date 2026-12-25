import { describe, expect, it } from "bun:test";
import {
  DEFAULT_LAB,
  EQ_BANDS,
  PITCH_MAX,
  PITCH_MIN,
  SPEED_MAX,
  SPEED_MIN,
} from "@/lib/dsp/lab-settings";
import {
  feedbackFrom,
  labFrom,
  shellFrom,
  visualsFrom,
} from "@/lib/policies/from-settings";
import { DEFAULT_SETTINGS } from "@/lib/settings/effective";
import { SETTINGS, type SettingsValues } from "@workspace/settings";

const stored = (changes: Partial<SettingsValues>): SettingsValues => ({
  ...DEFAULT_SETTINGS,
  ...changes,
});

describe("from-settings", () => {
  it("converts second-valued duration settings into milliseconds", () => {
    const values = stored({
      "feedback.toastDuration": 6,
      "feedback.undoWindow": 10,
      "lab.releaseDelay": 0,
    });

    expect(feedbackFrom(values).toastDurationMs).toBe(6000);
    expect(feedbackFrom(values).undoWindowMs).toBe(10_000);
    expect(labFrom(values).releaseDelayMs).toBe(0);
  });

  it("resolves rack defaults and clamps Lab speed/pitch ranges within bounds", () => {
    const defaults = labFrom(
      stored({ "lab.speedRange": null, "lab.pitchRange": null })
    );
    expect(defaults.speedRange).toEqual({ min: SPEED_MIN, max: SPEED_MAX });
    expect(defaults.pitchRange).toEqual({ min: PITCH_MIN, max: PITCH_MAX });

    const clamped = labFrom(
      stored({
        "lab.speedRange": { min: 0.75, max: 1.25 },
        "lab.pitchRange": { min: PITCH_MIN - 12, max: 5 },
      })
    );
    expect(clamped.speedRange).toEqual({ min: 0.75, max: 1.25 });
    expect(clamped.pitchRange).toEqual({ min: PITCH_MIN, max: 5 });
  });

  it("falls back to default rack presets when stored reverb preset or EQ bands are unknown or malformed", () => {
    const unknownReverb = labFrom(
      stored({
        "lab.reverb": { ...DEFAULT_LAB.rack.reverb, on: true, preset: "cave" },
      })
    );
    expect(unknownReverb.reverb).toEqual(DEFAULT_LAB.rack.reverb);

    const unknownKind = DEFAULT_LAB.rack.eq.bands.map((band, i) =>
      i === 3 ? { ...band, kind: "notch" } : band
    );
    const extraBand = [
      ...DEFAULT_LAB.rack.eq.bands,
      DEFAULT_LAB.rack.eq.bands[0]!,
    ];
    expect(extraBand).toHaveLength(EQ_BANDS + 1);
    for (const bands of [unknownKind, extraBand]) {
      expect(
        labFrom(stored({ "lab.eqPreset": { on: true, bands } })).eqPreset
      ).toEqual(DEFAULT_LAB.rack.eq);
    }
  });

  it("drops unknown strip ids and defaults omitted delete confirmations to true", () => {
    expect(
      visualsFrom(stored({ "visuals.strips": ["change", "sections"] })).strips
    ).toEqual(["change"]);

    const { confirmDeletes } = feedbackFrom(
      stored({ "feedback.confirmDeletes": { track: false } })
    );
    expect(confirmDeletes.track).toBe(false);
    expect(confirmDeletes.project).toBe(true);
    expect(confirmDeletes.collection).toBe(true);
  });

  it("preserves stored ordering and appends newly added default items, pins aside, for dock, palette, sidebar, and page sections", () => {
    const shell = shellFrom(
      stored({
        "layout.dockTabs": [{ id: "notes", shown: true }],
        "palette.emptyGroups": [{ id: "recent-sessions", shown: false }],
        "pages.trackSections": [
          { id: "lyrics", shown: true },
          { id: "overview", shown: true },
        ],
        "layout.sidebarSections": [
          { id: "tracks", shown: false, collapsed: true },
        ],
      })
    );

    expect(shell.dockTabs).toEqual([
      "notes",
      "home",
      "collections",
      "tracks",
      "search",
    ]);
    expect(shell.paletteEmptyGroups).toEqual([
      "pinned",
      "recent-tracks",
      "collections",
      "typed",
      "actions",
    ]);
    const trackSectionIds = shell.entityPageSections.track.map(({ id }) => id);
    expect(trackSectionIds.slice(0, 2)).toEqual(["lyrics", "overview"]);
    expect(trackSectionIds).toContain("relations");
    expect(shell.sidebarSections).toEqual([
      { id: "pinned", shown: true, collapsed: false },
      { id: "tracks", shown: false, collapsed: true },
      ...SETTINGS["layout.sidebarSections"].default.filter(
        ({ id }) => id !== "tracks" && id !== "pinned"
      ),
    ]);
  });
});
