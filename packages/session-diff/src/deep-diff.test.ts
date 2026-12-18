import { describe, expect, it } from "bun:test";
import {
  countDeepChanges,
  type DeepDiff,
  type DeepTrackDiff,
  formatAutomationLabel,
  formatBarRange,
  formatDb,
  formatDbTransition,
  formatMidiSummary,
  formatPanTransition,
  formatSectionLabel,
  hasDeepTrackDetails,
  indexDeepDiffByTrack,
  isDeepDiff,
  normalizeTrackName,
  parseDeepDiff,
  summarizeTrackDeepDiff,
} from "./index.js";

const trackDiff = (over: Partial<DeepTrackDiff> = {}): DeepTrackDiff => ({
  id: 1,
  name: "Lead",
  kind: "midi",
  status: "changed",
  devices: [],
  clips: [],
  automation: [],
  ...over,
});

const emptyDiff = (over: Partial<DeepDiff> = {}): DeepDiff => ({
  tracks: [],
  sections: [],
  samplesReplaced: [],
  truncated: false,
  ...over,
});

describe("formatDb & formatDbTransition", () => {
  it("formats null, -Infinity, unity, positive, and negative dB values", () => {
    expect(formatDb(null)).toBe("-∞ dB");
    expect(formatDb(-Infinity)).toBe("-∞ dB");
    expect(formatDb(Number.NaN)).toBe("-∞ dB");
    expect(formatDb(Infinity)).toBe("+∞ dB");

    expect(formatDb(0)).toBe("0.0 dB");
    expect(formatDb(-0)).toBe("0.0 dB");
    expect(formatDb(0.04)).toBe("0.0 dB");
    expect(formatDb(-0.04)).toBe("0.0 dB");

    expect(formatDb(0.05)).toBe("+0.1 dB");
    expect(formatDb(1.2)).toBe("+1.2 dB");
    expect(formatDb(6)).toBe("+6.0 dB");

    expect(formatDb(-0.05)).toBe("-0.1 dB");
    expect(formatDb(-3.5)).toBe("-3.5 dB");
    expect(formatDb(-70)).toBe("-70.0 dB");
  });

  it("formats dB transitions with arrows", () => {
    expect(formatDbTransition(0, -6)).toBe("0.0 dB → -6.0 dB");
    expect(formatDbTransition(null, -12.4)).toBe("-∞ dB → -12.4 dB");
    expect(formatDbTransition(-3.5, 1.2)).toBe("-3.5 dB → +1.2 dB");
    expect(formatDbTransition(-6, null)).toBe("-6.0 dB → -∞ dB");
  });
});

describe("formatPanTransition", () => {
  it("prefers DAW-supplied panDisplay labels when present", () => {
    expect(
      formatPanTransition({
        pan: { from: 0, to: 0.5 },
        panDisplay: { from: "C", to: "25R" },
      })
    ).toBe("C → 25R");
    expect(
      formatPanTransition({
        pan: { from: -0.48, to: 1 },
        panDisplay: { from: "24L", to: "50R" },
      })
    ).toBe("24L → 50R");
    expect(
      formatPanTransition({
        panDisplay: { from: null, to: "-32" },
      })
    ).toBe("— → -32");
  });

  it("falls back to generic normalized percentages when panDisplay is absent", () => {
    expect(formatPanTransition({ pan: { from: 0, to: 0.5 } })).toBe(
      "C → 50% R"
    );
    expect(formatPanTransition({ pan: { from: -1, to: 1 } })).toBe(
      "100% L → 100% R"
    );
    expect(formatPanTransition({ pan: { from: -1.4, to: 1.2 } })).toBe(
      "100% L → 100% R"
    );
    expect(formatPanTransition({ pan: { from: null, to: -0.25 } })).toBe(
      "— → 25% L"
    );
    expect(formatPanTransition({ pan: { from: Number.NaN, to: 0 } })).toBe(
      "— → C"
    );
    expect(formatPanTransition({})).toBe("— → —");
  });
});

describe("formatMidiSummary", () => {
  it("formats polyphonic chords, monophonic lines, basslines, deltas, and DAW-supplied note names", () => {
    expect(
      formatMidiSummary({
        noteCountBefore: 4,
        noteCountAfter: 8,
        minKey: 48,
        maxKey: 79,
        minKeyName: "C2",
        maxKeyName: "G4",
        maxPolyphony: 4,
      })
    ).toBe("+4 notes · chords · C2–G4");

    expect(
      formatMidiSummary({
        noteCountBefore: 10,
        noteCountAfter: 8,
        minKey: 60,
        maxKey: 72,
        minKeyName: "C3",
        maxKeyName: "C4",
        maxPolyphony: 1,
      })
    ).toBe("-2 notes · monophonic line · C3–C4");

    expect(
      formatMidiSummary({
        noteCountBefore: 7,
        noteCountAfter: 8,
        minKey: 36,
        maxKey: 48,
        minKeyName: "C1",
        maxKeyName: "C2",
        maxPolyphony: 1,
      })
    ).toBe("+1 note · monophonic bassline · C1–C2");

    expect(
      formatMidiSummary({
        noteCountBefore: 5,
        noteCountAfter: 4,
        minKey: 60,
        maxKey: 60,
        minKeyName: "C3",
        maxKeyName: "C3",
        maxPolyphony: 2,
      })
    ).toBe("-1 note · C3");

    // Supports non-Ableton DAW octave conventions (e.g. FL Studio C5 = MIDI 60) verbatim.
    expect(
      formatMidiSummary({
        noteCountBefore: 0,
        noteCountAfter: 4,
        minKey: 60,
        maxKey: 67,
        minKeyName: "C5",
        maxKeyName: "G5",
        maxPolyphony: 3,
      })
    ).toBe("+4 notes · chords · C5–G5");

    // Reversed min/max keys swap labels cleanly.
    expect(
      formatMidiSummary({
        noteCountBefore: 6,
        noteCountAfter: 6,
        minKey: 67,
        maxKey: 60,
        minKeyName: "G3",
        maxKeyName: "C3",
        maxPolyphony: 3,
      })
    ).toBe("6 notes · chords · C3–G3");

    // Omits pitch range when DAW did not supply note names.
    expect(
      formatMidiSummary({
        noteCountBefore: 2,
        noteCountAfter: 5,
        minKey: 60,
        maxKey: 67,
        maxPolyphony: 3,
      })
    ).toBe("+3 notes · chords");

    expect(
      formatMidiSummary({
        noteCountBefore: 0,
        noteCountAfter: 0,
        minKey: null,
        maxKey: null,
        maxPolyphony: 0,
      })
    ).toBe("");
  });

  it("respects explicit added and removed clip statuses", () => {
    expect(
      formatMidiSummary(
        {
          noteCountBefore: 0,
          noteCountAfter: 12,
          minKey: 60,
          maxKey: 76,
          minKeyName: "C3",
          maxKeyName: "E4",
          maxPolyphony: 3,
        },
        "added"
      )
    ).toBe("12 notes · chords · C3–E4");

    expect(
      formatMidiSummary(
        {
          noteCountBefore: 6,
          noteCountAfter: 0,
          minKey: 48,
          maxKey: 60,
          minKeyName: "C2",
          maxKeyName: "C3",
          maxPolyphony: 1,
        },
        "removed"
      )
    ).toBe("-6 notes · monophonic line · C2–C3");
  });
});

describe("formatSectionLabel", () => {
  it("uses DAW-supplied displayName and falls back to splitting CamelCase tags", () => {
    expect(
      formatSectionLabel({ tag: "PreHearTrack", displayName: "Cue / Pre-hear" })
    ).toBe("Cue / Pre-hear");
    expect(
      formatSectionLabel({ tag: "MainTrack", displayName: "Main track" })
    ).toBe("Main track");
    expect(formatSectionLabel({ tag: "MasterTrack" })).toBe("Master track");
    expect(formatSectionLabel({ tag: "custom_bus-1" })).toBe("Custom bus 1");
    expect(formatSectionLabel({ tag: "   " })).toBe("Section");
  });
});

describe("formatBarRange & formatAutomationLabel", () => {
  it("formats bar ranges with and without locators", () => {
    expect(formatBarRange([9, 17], "Chorus")).toBe("bars 9–17 · Chorus");
    expect(formatBarRange([9, 17])).toBe("bars 9–17");
    expect(formatBarRange([9, 9], "Drop")).toBe("bar 9 · Drop");
    expect(formatBarRange([1, 4.5], "Intro")).toBe("bars 1–4.5 · Intro");
    expect(formatBarRange([17, 9])).toBe("bars 9–17");
    expect(formatBarRange(null, "Verse")).toBe("Verse");
    expect(formatBarRange(null, "   ")).toBe("");
    expect(formatBarRange(null, null)).toBe("");
    expect(formatBarRange([Number.NaN, 8], "Bridge")).toBe("Bridge");
  });

  it("formats automation target labels by status", () => {
    expect(formatAutomationLabel({ target: "Volume", status: "added" })).toBe(
      "Volume (added)"
    );
    expect(
      formatAutomationLabel({
        target: "Auto Filter Frequency",
        status: "changed",
      })
    ).toBe("Auto Filter Frequency (edited)");
    expect(formatAutomationLabel({ target: "Pan", status: "removed" })).toBe(
      "Pan (removed)"
    );
    expect(formatAutomationLabel({ target: "  ", status: "changed" })).toBe(
      "Automation (edited)"
    );
  });
});

describe("summarizeTrackDeepDiff & hasDeepTrackDetails", () => {
  it("returns empty summary when a track has no expandable deep details", () => {
    const renamedOnly = trackDiff({ previousName: "Old Lead" });
    expect(hasDeepTrackDetails(renamedOnly)).toBe(false);
    expect(summarizeTrackDeepDiff(renamedOnly)).toEqual({
      total: 0,
      counts: {
        mixer: 0,
        routing: 0,
        frozen: 0,
        devices: 0,
        clips: 0,
        automation: 0,
      },
      badges: [],
      label: "",
    });

    const emptyWrappers = trackDiff({
      mixer: { volumeDb: null, pan: null, muted: null, sends: [] },
      routing: { input: null, output: null },
      frozen: null,
    });
    expect(hasDeepTrackDetails(emptyWrappers)).toBe(false);
  });

  it("uses specific labels for single mixer changes and generic label for multi-field mixer", () => {
    expect(
      summarizeTrackDeepDiff(
        trackDiff({ mixer: { volumeDb: { from: 0, to: -3 }, sends: [] } })
      ).label
    ).toBe("volume");

    expect(
      summarizeTrackDeepDiff(
        trackDiff({
          mixer: {
            pan: { from: 0, to: 0.5 },
            panDisplay: { from: "C", to: "25R" },
            sends: [],
          },
        })
      )
    ).toMatchObject({ total: 1, label: "pan" });

    expect(
      summarizeTrackDeepDiff(
        trackDiff({ mixer: { muted: { from: false, to: true }, sends: [] } })
      ).label
    ).toBe("muted");

    expect(
      summarizeTrackDeepDiff(
        trackDiff({ mixer: { muted: { from: true, to: false }, sends: [] } })
      ).label
    ).toBe("unmuted");

    expect(
      summarizeTrackDeepDiff(
        trackDiff({
          mixer: {
            sends: [{ target: "A Reverb", fromDb: null, toDb: -10 }],
          },
        })
      ).label
    ).toBe("1 send");

    const multi = summarizeTrackDeepDiff(
      trackDiff({
        mixer: {
          volumeDb: { from: 0, to: -3 },
          pan: { from: 0, to: -0.2 },
          sends: [{ target: "A Reverb", fromDb: -12, toDb: -6 }],
        },
        routing: { output: { from: "Master", to: "Drum Bus" } },
        frozen: { from: false, to: true },
        devices: [
          {
            name: "EQ Eight",
            tag: "Eq8",
            status: "changed",
            isPlugin: false,
            params: [{ name: "Band 1 Freq", from: "100", to: "150" }],
            blobChanged: false,
            rackChanged: false,
          },
          {
            name: "Serum 2",
            tag: "PluginDevice",
            status: "changed",
            isPlugin: true,
            params: [],
            blobChanged: true,
            rackChanged: false,
          },
        ],
        clips: [
          {
            kind: "midi",
            name: "Chorus Chords",
            status: "changed",
            contentChanged: true,
          },
        ],
        automation: [
          { target: "Volume", status: "added" },
          { target: "Auto Filter Frequency", status: "changed" },
        ],
      })
    );

    expect(
      hasDeepTrackDetails(trackDiff({ frozen: { from: true, to: false } }))
    ).toBe(true);
    expect(multi.total).toBe(10);
    expect(multi.counts).toEqual({
      mixer: 3,
      routing: 1,
      frozen: 1,
      devices: 2,
      clips: 1,
      automation: 2,
    });
    expect(multi.badges).toEqual([
      { kind: "mixer", count: 3, label: "mixer" },
      { kind: "routing", count: 1, label: "routing" },
      { kind: "frozen", count: 1, label: "frozen" },
      { kind: "devices", count: 2, label: "2 devices" },
      { kind: "clips", count: 1, label: "1 clip" },
      { kind: "automation", count: 2, label: "2 automation lanes" },
    ]);
    expect(multi.label).toBe(
      "mixer · routing · frozen · 2 devices · 1 clip · 2 automation lanes"
    );
  });
});

describe("indexDeepDiffByTrack", () => {
  it("resolves tracks by DAW id first, then normalized name and previousName fallback", () => {
    const lead = trackDiff({
      id: 42,
      name: "  Lead   Synth ",
      previousName: "Synth 1",
      kind: "midi",
    });
    const master = trackDiff({
      id: null,
      name: "Master",
      kind: "master",
    });
    const bassAudio = trackDiff({
      id: null,
      name: "Bass",
      kind: "audio",
      status: "changed",
    });
    const bassGroup = trackDiff({
      id: null,
      name: "Bass",
      kind: "group",
      status: "added",
    });

    const index = indexDeepDiffByTrack(
      emptyDiff({ tracks: [lead, master, bassAudio, bassGroup] })
    );

    expect(normalizeTrackName("  Lead   Synth ")).toBe("lead synth");
    expect(index.byId.get(42)).toBe(lead);
    expect(index.byName.get("lead synth")).toBe(lead);

    // Direct id or string lookup
    expect(index.get(42)).toBe(lead);
    expect(index.get("lead synth")).toBe(lead);
    expect(index.get("synth 1")).toBe(lead);

    // Structured lookup matching id even if name differs
    expect(index.get({ id: 42, name: "Renamed Again", kind: "midi" })).toBe(
      lead
    );

    // Fallback to normalized name when DAW id is null on DeepTrackDiff (e.g. Master)
    expect(index.get({ id: 999, name: "master", kind: "master" })).toBe(master);

    // Fallback via TrackRow `was` field
    expect(
      index.get({ name: "Brand New Name", was: "Synth 1", status: "renamed" })
    ).toBe(lead);

    // Disambiguates duplicate names by kind and status
    expect(index.get({ name: "bass", kind: "group" })).toBe(bassGroup);
    expect(index.get({ name: "bass", kind: "audio" })).toBe(bassAudio);
    expect(index.get({ name: "bass", status: "added" })).toBe(bassGroup);

    // Never pairs two tracks with distinct explicit DAW ids that happen to share a name
    expect(
      index.get({ id: 99, name: "Lead Synth", kind: "midi" })
    ).toBeUndefined();
    expect(
      index.get({ id: 99, name: "Synth 1", kind: "midi" })
    ).toBeUndefined();
    expect(index.get("")).toBeUndefined();
  });
});

describe("countDeepChanges", () => {
  it("counts empty, truncated, track, section, and replaced sample changes", () => {
    expect(countDeepChanges(emptyDiff({ truncated: true }))).toEqual({
      total: 0,
      tracks: 0,
      sections: 0,
      samplesReplaced: 0,
      mixer: 0,
      routing: 0,
      frozen: 0,
      devices: 0,
      clips: 0,
      automation: 0,
      sectionDetails: 0,
    });

    const diff = emptyDiff({
      tracks: [
        // Empty added track still counts as 1 change
        trackDiff({ id: 1, name: "New Audio", kind: "audio", status: "added" }),
        // Track with 1 mixer + 1 clip + 1 automation = 3 changes
        trackDiff({
          id: 2,
          name: "Drums",
          mixer: { volumeDb: { from: -2, to: 0 }, sends: [] },
          clips: [
            {
              kind: "audio",
              name: "Loop",
              status: "added",
              sampleName: "break.wav",
              contentChanged: true,
            },
          ],
          automation: [{ target: "Volume", status: "added" }],
        }),
      ],
      sections: [
        {
          tag: "MainTrack",
          status: "changed",
          mixer: { volumeDb: { from: 0, to: -0.5 }, sends: [] },
          devices: [
            {
              name: "Limiter",
              tag: "Limiter",
              status: "added",
              isPlugin: false,
              params: [],
              blobChanged: false,
              rackChanged: false,
            },
          ],
          automation: [],
          details: ["+Limiter"],
        },
        {
          tag: "Transport",
          status: "changed",
          devices: [],
          automation: [],
          details: [],
        },
      ],
      samplesReplaced: ["kick.wav", "snare.wav"],
      truncated: true,
    });

    expect(countDeepChanges(diff)).toEqual({
      total: 10,
      tracks: 2,
      sections: 2,
      samplesReplaced: 2,
      mixer: 2,
      routing: 0,
      frozen: 0,
      devices: 1,
      clips: 1,
      automation: 1,
      sectionDetails: 1,
    });
  });
});

describe("isDeepDiff & parseDeepDiff", () => {
  it("accepts a full contract-compliant DeepDiff object and JSON payload", () => {
    const valid: DeepDiff = {
      tracks: [
        {
          id: 7,
          name: "Lead Vox",
          previousName: "Vox",
          kind: "audio",
          status: "changed",
          groupPath: ["Vocals"],
          mixer: {
            volumeDb: { from: -6, to: -3.5 },
            pan: { from: 0, to: -0.25 },
            panDisplay: { from: "C", to: "13L" },
            muted: { from: false, to: false },
            sends: [{ target: "A Reverb", fromDb: null, toDb: -12 }],
          },
          routing: {
            input: { from: "Ext. In 1", to: "Ext. In 2" },
            output: { from: "Master", to: "Vocals" },
          },
          frozen: { from: false, to: true },
          devices: [
            {
              name: "EQ Eight",
              tag: "Eq8",
              status: "changed",
              isPlugin: false,
              bypassed: { from: false, to: true },
              params: [{ name: "Band 1 Freq", from: "100", to: "120" }],
              moreParamsCount: 2,
              blobChanged: false,
              rackChanged: false,
            },
          ],
          clips: [
            {
              kind: "midi",
              name: "Chorus Chords",
              status: "changed",
              sampleName: null,
              barRange: [9, 17],
              locator: "Chorus",
              disabled: { from: false, to: false },
              contentChanged: true,
              midiSummary: {
                noteCountBefore: 4,
                noteCountAfter: 8,
                minKey: 48,
                maxKey: 79,
                minKeyName: "C2",
                maxKeyName: "G4",
                maxPolyphony: 3,
              },
            },
          ],
          automation: [{ target: "Volume", status: "added" }],
        },
      ],
      sections: [
        {
          tag: "MainTrack",
          displayName: "Main track",
          status: "changed",
          mixer: null,
          devices: [],
          automation: [],
          details: ["tweaked Limiter"],
        },
      ],
      samplesReplaced: ["kick.wav"],
      truncated: false,
    };

    expect(isDeepDiff(valid)).toBe(true);
    expect(parseDeepDiff(valid)).toEqual(valid);
    expect(parseDeepDiff(JSON.stringify(valid))).toEqual(valid);
  });

  it("rejects malformed JSON, missing fields, invalid enums, and non-finite numbers", () => {
    expect(isDeepDiff(null)).toBe(false);
    expect(isDeepDiff({})).toBe(false);
    expect(parseDeepDiff("{not valid json")).toBeNull();
    expect(parseDeepDiff("[]")).toBeNull();

    // Invalid track kind
    expect(
      isDeepDiff({
        ...emptyDiff(),
        tracks: [{ ...trackDiff(), kind: "aux" }],
      })
    ).toBe(false);

    // Invalid change status
    expect(
      isDeepDiff({
        ...emptyDiff(),
        tracks: [{ ...trackDiff(), status: "renamed" }],
      })
    ).toBe(false);

    // Malformed barRange
    expect(
      isDeepDiff({
        ...emptyDiff(),
        tracks: [
          trackDiff({
            clips: [
              {
                kind: "audio",
                name: "Clip",
                status: "added",
                barRange: [1] as unknown as [number, number],
                contentChanged: true,
              },
            ],
          }),
        ],
      })
    ).toBe(false);

    // Non-finite number in volumeDb
    expect(
      isDeepDiff({
        ...emptyDiff(),
        tracks: [
          trackDiff({
            mixer: {
              volumeDb: { from: Number.NaN, to: 0 },
              sends: [],
            },
          }),
        ],
      })
    ).toBe(false);

    // Negative moreParamsCount
    expect(
      isDeepDiff({
        ...emptyDiff(),
        tracks: [
          trackDiff({
            devices: [
              {
                name: "Eq8",
                tag: "Eq8",
                status: "changed",
                isPlugin: false,
                params: [],
                moreParamsCount: -1,
                blobChanged: false,
                rackChanged: false,
              },
            ],
          }),
        ],
      })
    ).toBe(false);

    // Non-string panDisplay transition value
    expect(
      isDeepDiff({
        ...emptyDiff(),
        tracks: [
          trackDiff({
            mixer: {
              panDisplay: { from: 0 as unknown as string, to: "25R" },
              sends: [],
            },
          }),
        ],
      })
    ).toBe(false);

    // Non-string minKeyName in midiSummary
    expect(
      isDeepDiff({
        ...emptyDiff(),
        tracks: [
          trackDiff({
            clips: [
              {
                kind: "midi",
                name: "Clip",
                status: "changed",
                contentChanged: true,
                midiSummary: {
                  noteCountBefore: 1,
                  noteCountAfter: 2,
                  minKey: 60,
                  maxKey: 64,
                  minKeyName: 60 as unknown as string,
                  maxKeyName: "E3",
                  maxPolyphony: 1,
                },
              },
            ],
          }),
        ],
      })
    ).toBe(false);

    // Non-string section displayName
    expect(
      isDeepDiff({
        ...emptyDiff(),
        sections: [
          {
            tag: "MainTrack",
            displayName: 42 as unknown as string,
            status: "changed",
            devices: [],
            automation: [],
            details: [],
          },
        ],
      })
    ).toBe(false);
  });

  it("disambiguates duplicate ID-less tracks by occurrence in indexDeepDiffByTrack", () => {
    const first = trackDiff({
      id: null,
      name: "Audio",
      mixer: { volumeDb: { from: 0, to: -2 }, sends: [] },
    });
    const second = trackDiff({
      id: null,
      name: "Audio",
      mixer: { volumeDb: { from: 0, to: -6 }, sends: [] },
    });
    const index = indexDeepDiffByTrack({
      ...emptyDiff(),
      tracks: [first, second],
    });

    expect(index.get({ name: "Audio", occurrence: 0 })).toBe(first);
    expect(index.get({ name: "Audio", occurrence: 1 })).toBe(second);
  });
});
