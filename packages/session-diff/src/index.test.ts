import type { SaveMeta, SessionTrack } from "./meta.js";
import { describe, expect, it } from "bun:test";
import { diffFormat } from "./format.js";
import { diffSaves, diffSave, diffStructure } from "./index.js";
import { sampleDelta } from "./samples.js";
import { structureFacet } from "./structure.js";
import { rowTree } from "./tree.js";

const track = (
  name: string,
  devices: string[] = [],
  kind: SessionTrack["kind"] = "audio"
): SessionTrack => ({ kind, name, devices });

const meta = (over: Partial<SaveMeta> = {}): SaveMeta => ({
  tempo: "126",
  timeSignature: "4/4",
  rootNote: "A",
  scale: "Minor",
  tracksCount: null,
  scenesCount: null,
  dawVersion: null,
  samplePaths: null,
  structure: null,
  ...over,
});

const structure = (
  tracks: SessionTrack[],
  clips = { audio: 0, midi: 0 },
  extra: Partial<
    Pick<NonNullable<SaveMeta["structure"]>, "plugins" | "truncated">
  > = {}
): SaveMeta["structure"] => ({ tracks, clips, ...extra });

const labels = (chips: { label: string }[]): string[] =>
  chips.map((c) => c.label);

describe("diffSaves", () => {
  it("handles first save, unchanged saves, numeric tempo equality, and invalid tempos without NaN", () => {
    expect(diffSaves(null, meta())).toEqual([
      { kind: "first", label: "First save seen" },
    ]);
    expect(diffSaves(meta(), meta())).toEqual([]);
    expect(diffSaves(meta(), meta({ tempo: "126.0" }))).toEqual([]);
    expect(diffSaves(meta({ tempo: "abc" }), meta({ tempo: "NaN" }))).toEqual(
      []
    );
    expect(diffSaves(meta({ tempo: "126" }), meta({ tempo: "" }))).toEqual([]);
    expect(
      labels(diffSaves(meta({ tempo: "invalid" }), meta({ tempo: "128" })))
    ).toEqual(["tempo — → 128"]);
    expect(
      labels(
        diffSaves(
          meta({ structure: null }),
          meta({ structure: null, tempo: "130" })
        )
      )
    ).toEqual(["tempo 126 → 130"]);
  });

  it("formats musical transitions using default and viewer-configured formats", () => {
    const chips = diffSaves(
      meta(),
      meta({ tempo: "128", timeSignature: "3/4", scale: "Major" })
    );
    expect(chips).toEqual([
      { kind: "tempo", label: "tempo 126 → 128", from: "126", to: "128" },
      {
        kind: "timeSignature",
        label: "time sig 4/4 → 3/4",
        from: "4/4",
        to: "3/4",
      },
      {
        kind: "key",
        label: "key A Minor → A Major",
        from: "A Minor",
        to: "A Major",
      },
    ]);
    expect(labels(diffSaves(meta(), meta({ rootNote: "C" })))).toEqual([
      "key A Minor → C Minor",
    ]);

    const format = diffFormat({
      keyNotation: "camelot",
      tempo: { rounding: "integer", suffix: true },
    });
    expect(
      labels(
        diffSaves(
          meta(),
          meta({ rootNote: "C", tempo: "128.4" }),
          undefined,
          format
        )
      )
    ).toEqual(["tempo 126 BPM → 128 BPM", "key 8A → 5A"]);

    const flats = diffFormat({ keyNotation: "flats" });
    expect(
      diffSaves(meta({ rootNote: "C#" }), meta({ rootNote: "C#" }), [], flats)
    ).toEqual([]);
    expect(
      labels(diffSaves(meta(), meta({ rootNote: "C#" }), [], flats))
    ).toEqual(["key A Minor → D♭ Minor"]);
  });

  it("tracks adds, removes, renames, and guards against mismatched same-index replacements", () => {
    const addRemove = diffSaves(
      meta({
        structure: structure([track("Vox"), track("Bass", ["Saturator"])]),
      }),
      meta({
        structure: structure([
          track("Vox"),
          track("Keys", ["Simpler"]),
          track("Perc", ["Drum Rack"]),
        ]),
      })
    );
    expect(labels(addRemove)).toEqual(["+2 tracks", "−1 track"]);
    expect(addRemove.map((c) => c.sign)).toEqual(["add", "remove"]);

    expect(
      diffSaves(
        meta({
          structure: structure([track("Vox", ["Reverb"]), track("Bass")]),
        }),
        meta({
          structure: structure([track("Vox (dry)", ["Reverb"]), track("Bass")]),
        })
      )
    ).toEqual([
      {
        kind: "rename",
        label: "Vox → Vox (dry)",
        from: "Vox",
        to: "Vox (dry)",
      },
    ]);

    expect(
      labels(
        diffSaves(
          meta({ structure: structure([track("Vox", ["Reverb"])]) }),
          meta({ structure: structure([track("Gtr", ["Saturator"])]) })
        )
      )
    ).toEqual(["+1 track", "−1 track"]);
  });

  it("ignores track-number shifts on auto-numbered tracks while still reporting genuine renames", () => {
    const t = (
      name: string,
      id?: number,
      kind: SessionTrack["kind"] = "audio"
    ): SessionTrack => ({ kind, name, devices: [], ...(id != null && { id }) });

    const before = meta({
      structure: structure([
        t("1-Deleted", 10),
        t("2 Audio", 11),
        t("3-Group", 12, "group"),
        t("4-Serum 2", 13, "midi"),
        t("05 Kick", 14),
        t("6-119-Audio 0001", 15),
        t("Audio #1", 16),
        t("A Reverb", 17, "return"),
        t("B Delay", 18, "return"),
      ]),
    });
    const after = meta({
      structure: structure([
        t("1 Audio", 11),
        t("2-Group", 12, "group"),
        t("3-Serum 2", 13, "midi"),
        t("04 Kick", 14),
        t("5-119-Audio 0001", 15),
        t("Audio #1", 16),
        t("A Delay", 18, "return"),
      ]),
    });
    expect(labels(diffSaves(before, after))).toEqual(["−2 tracks"]);
    expect(
      diffStructure(before, after)
        .rows.filter((r) => r.status !== "same")
        .map((r) => [r.name, r.status])
    ).toEqual([
      ["1-Deleted", "removed"],
      ["A Reverb", "removed"],
    ]);

    expect(
      labels(
        diffSaves(
          meta({
            structure: structure([
              t("1-Deleted"),
              t("2 Audio"),
              t("3-Group", undefined, "group"),
              t("4-Serum 2", undefined, "midi"),
            ]),
          }),
          meta({
            structure: structure([
              t("1 Audio"),
              t("2-Group", undefined, "group"),
              t("3-Serum 2", undefined, "midi"),
            ]),
          })
        )
      )
    ).toEqual(["−1 track"]);

    const renamedAfter = meta({
      structure: structure([
        t("1 Vox", 11),
        t("Group", 12, "group"),
        t("3-Serum 2", 13, "midi"),
        t("04 Kick", 14),
        t("5-119-Audio 0001", 15),
        t("Audio #1", 16),
        t("A Delay", 18, "return"),
      ]),
    });
    expect(labels(diffSaves(before, renamedAfter))).toEqual([
      "−2 tracks",
      "2 Audio → 1 Vox",
      "3-Group → Group",
    ]);
  });

  it("disambiguates duplicate track names and prefers track IDs when present", () => {
    const beforeDup = meta({
      structure: structure([track("Audio", ["Reverb"]), track("Audio", [])]),
    });
    const afterDup = meta({
      structure: structure([
        track("Audio", ["Reverb"]),
        track("Audio", ["Delay"]),
        track("Audio", []),
      ]),
    });
    expect(labels(diffSaves(beforeDup, afterDup))).toEqual([
      "+1 track",
      "+Delay on Audio",
    ]);

    const beforeById = meta({
      structure: structure([
        { kind: "audio", name: "Vox", devices: ["Reverb"], id: 1 },
        { kind: "audio", name: "Vox", devices: ["Delay"], id: 2 },
      ]),
    });
    const afterById = meta({
      structure: structure([
        {
          kind: "audio",
          name: "Lead Vox",
          devices: ["Reverb", "EQ Eight"],
          id: 1,
        },
        { kind: "audio", name: "Vox", devices: ["Delay"], id: 2 },
      ]),
    });
    expect(labels(diffSaves(beforeById, afterById))).toEqual([
      "Vox → Lead Vox",
      "+EQ Eight on Lead Vox",
    ]);
  });

  it("diffs devices as a multiset and caps individual device chips at 3", () => {
    const single = diffSaves(
      meta({ structure: structure([track("Lead", ["Reverb", "EQ Eight"])]) }),
      meta({ structure: structure([track("Lead", ["Reverb", "Serum 2"])]) })
    );
    expect(labels(single)).toEqual(["+Serum 2 on Lead", "−EQ Eight on Lead"]);
    expect(single.map((c) => c.sign)).toEqual(["add", "remove"]);

    const beforeMulti = meta({
      structure: structure([track("Bass", ["EQ Eight"])]),
    });
    const afterMulti = meta({
      structure: structure([track("Bass", ["EQ Eight", "EQ Eight"])]),
    });
    expect(labels(diffSaves(beforeMulti, afterMulti))).toEqual([
      "+EQ Eight on Bass",
    ]);
    expect(
      diffStructure(beforeMulti, afterMulti).rows[0]?.devices.map((d) => [
        d.name,
        d.status,
      ])
    ).toEqual([
      ["EQ Eight", "same"],
      ["EQ Eight", "added"],
    ]);
    expect(labels(diffSaves(afterMulti, beforeMulti))).toEqual([
      "−EQ Eight on Bass",
    ]);
    expect(
      diffStructure(afterMulti, beforeMulti).rows[0]?.devices.map((d) => [
        d.name,
        d.status,
      ])
    ).toEqual([
      ["EQ Eight", "same"],
      ["EQ Eight", "removed"],
    ]);

    expect(
      labels(
        diffSaves(
          meta({
            structure: structure(
              ["A", "B", "C", "D", "E"].map((n) => track(n))
            ),
          }),
          meta({
            structure: structure(
              ["A", "B", "C", "D", "E"].map((n) => track(n, ["Reverb"]))
            ),
          })
        )
      )
    ).toEqual([
      "+Reverb on A",
      "+Reverb on B",
      "+Reverb on C",
      "2 device changes",
    ]);
  });

  it("reports clip, sample, scene, and DAW version deltas in fixed chip order", () => {
    const clips = diffSaves(
      meta({ structure: structure([], { audio: 20, midi: 4 }) }),
      meta({ structure: structure([], { audio: 8, midi: 5 }) })
    );
    expect(labels(clips)).toEqual(["−12 audio clips", "+1 midi clip"]);

    const samples = diffSaves(
      meta({ samplePaths: ["/kick.wav", "/snare.wav"] }),
      meta({ samplePaths: ["/kick.wav", "/hat.wav", "/clap.wav"] })
    );
    expect(labels(samples)).toEqual(["+2 samples", "−1 sample"]);

    expect(
      diffSaves(meta({ scenesCount: 8 }), meta({ scenesCount: 10 }))
    ).toEqual([{ kind: "scenes", label: "+2 scenes", sign: "add" }]);
    expect(
      diffSaves(
        meta({ dawVersion: "Ableton Live 12.2" }),
        meta({ dawVersion: "Ableton Live 12.3" })
      )
    ).toEqual([
      {
        kind: "dawVersion",
        label: "Ableton Live 12.2 → Ableton Live 12.3",
        from: "Ableton Live 12.2",
        to: "Ableton Live 12.3",
      },
    ]);

    const ordered = diffSaves(
      meta({
        samplePaths: ["/kick.wav"],
        structure: structure([track("Vox", ["Reverb"])], { audio: 4, midi: 0 }),
      }),
      meta({
        tempo: "130",
        samplePaths: ["/kick.wav", "/snare.wav"],
        structure: structure(
          [track("Vox", ["Reverb", "Serum 2"]), track("Keys")],
          { audio: 6, midi: 0 }
        ),
      })
    );
    expect(ordered.map((c) => c.kind)).toEqual([
      "tempo",
      "tracks",
      "devices",
      "clips",
      "samples",
    ]);
  });
});

describe("diffStructure", () => {
  it("preserves track colours, plugin origins from either side, and truncation state", () => {
    const coloured = (name: string, color: string): SessionTrack => ({
      ...track(name),
      color,
    });
    const colorDiff = diffStructure(
      meta({
        structure: structure(
          [coloured("Vox", "#ff3636"), coloured("Riser", "#5480e4")],
          undefined,
          { truncated: true }
        ),
      }),
      meta({ structure: structure([coloured("Vox", "#ffa529")]) })
    );
    expect(colorDiff.rows.map((r) => [r.name, r.status, r.color])).toEqual([
      ["Vox", "same", "#ffa529"],
      ["Riser", "removed", "#5480e4"],
    ]);
    expect(colorDiff.truncated).toBe(true);

    const pluginDiff = diffStructure(
      meta({
        structure: structure([track("Lead", ["Serum 2"])], undefined, {
          plugins: { "Serum 2": { host: "vst3" } },
        }),
      }),
      meta({
        structure: structure([track("Lead", ["Serum 2", "Reverb"])]),
      })
    );
    expect(pluginDiff.rows[0]!.devices).toEqual([
      { name: "Serum 2", status: "same", origin: "plugin", host: "vst3" },
      { name: "Reverb", status: "added", origin: "builtin" },
    ]);
  });

  it("carries DAW track and group IDs onto surviving and removed rows", () => {
    const grouped = (
      name: string,
      id: number,
      groupId?: number,
      kind: SessionTrack["kind"] = "audio"
    ): SessionTrack => ({
      kind,
      name,
      devices: [],
      id,
      ...(groupId != null && { groupId }),
    });

    const before = meta({
      structure: structure([
        grouped("DRUMS", 73, undefined, "group"),
        grouped("Snare", 74, 73),
        grouped("Hats", 75, 73),
      ]),
    });
    const after = meta({
      structure: structure([
        grouped("DRUMS", 73, undefined, "group"),
        grouped("Snare", 74, 73),
      ]),
    });

    const diff = diffStructure(before, after);
    expect(diff.rows.map((r) => [r.name, r.status, r.id, r.groupId])).toEqual([
      ["DRUMS", "same", 73, undefined],
      ["Snare", "same", 74, 73],
      ["Hats", "removed", 75, 73],
    ]);

    const legacy = diffStructure(
      null,
      meta({ structure: structure([track("Vox"), track("Bass")]) })
    );
    expect(legacy.rows.map((r) => [r.status, r.id, r.groupId])).toEqual([
      ["same", undefined, undefined],
      ["same", undefined, undefined],
    ]);
  });

  it("places removed tracks at their former index, pairs renames, and appends removed devices", () => {
    const removedDiff = diffStructure(
      meta({
        structure: structure([track("Vox"), track("Bass"), track("Drum")]),
      }),
      meta({ structure: structure([track("Vox"), track("Drum")]) })
    );
    expect(removedDiff.rows.map((r) => [r.name, r.status])).toEqual([
      ["Vox", "same"],
      ["Bass", "removed"],
      ["Drum", "same"],
    ]);

    const renamedDiff = diffStructure(
      meta({
        structure: structure([track("Vox", ["Reverb"])]),
      }),
      meta({ structure: structure([track("Vox (dry)", ["Reverb"])]) })
    );
    expect(renamedDiff.rows[0]).toMatchObject({
      name: "Vox (dry)",
      was: "Vox",
      status: "renamed",
    });

    const deviceDiff = diffStructure(
      meta({ structure: structure([track("Lead", ["Reverb", "EQ Eight"])]) }),
      meta({ structure: structure([track("Lead", ["Reverb", "Serum 2"])]) })
    );
    expect(deviceDiff.rows[0]).toMatchObject({
      name: "Lead",
      status: "changed",
      devices: [
        { name: "Reverb", status: "same", origin: "builtin" },
        { name: "Serum 2", status: "added", origin: "builtin" },
        { name: "EQ Eight", status: "removed", origin: "builtin" },
      ],
    });
  });

  it("guards rowTree against multi-node groupId cycles", () => {
    const rows = diffStructure(
      null,
      meta({
        structure: structure([
          { kind: "group", name: "Group A", devices: [], id: 1, groupId: 2 },
          { kind: "group", name: "Group B", devices: [], id: 2, groupId: 1 },
        ]),
      })
    ).rows;
    const roots = rowTree(rows);
    expect(roots).toHaveLength(1);
    expect(roots[0]?.row.id).toBe(2);
    expect(roots[0]?.children.map((c) => c.row.id)).toEqual([1]);
    expect(roots[0]?.children[0]?.children).toEqual([]);
  });
});

describe("diffSave", () => {
  const ABLETON = [
    "tempo",
    "key",
    "timeSignature",
    "dawVersion",
    "structure",
    "clips",
    "scenes",
    "plugins",
    "samplePaths",
    "backups",
    "trackColors",
  ];

  it("builds readouts in facet order, lists sample deltas, and handles first/unchanged saves", () => {
    const before = meta({
      tempo: "124",
      samplePaths: ["/kick.wav", "/snare.wav"],
      structure: structure([track("Vox")], { audio: 38, midi: 54 }),
    });
    const after = meta({
      tempo: "128.0",
      samplePaths: ["/kick.wav", "/hat.wav"],
      structure: structure([track("Vox")], { audio: 44, midi: 54 }),
    });

    const diff = diffSave(before, after, ABLETON);
    expect(diff.readouts.map((r) => r.gauge)).toEqual(["ruler", "meters"]);
    expect(diff.readouts[0]).toMatchObject({
      label: "Tempo",
      from: 124,
      to: 128,
    });
    expect(diff.readouts[1]).toEqual({
      gauge: "meters",
      label: "Clips",
      meters: [
        { label: "Audio", from: 38, to: 44 },
        { label: "MIDI", from: 54, to: 54 },
      ],
    });
    expect(diff.samples).toEqual({
      added: ["/hat.wav"],
      removed: ["/snare.wav"],
    });

    const first = diffSave(null, after, ABLETON);
    expect(first).toMatchObject({
      first: true,
      changed: false,
      chips: [],
      readouts: [],
      samples: { added: [], removed: [] },
    });
    expect(first.structure?.rows.map((r) => r.status)).toEqual(["same"]);

    expect(diffSave(after, after, ABLETON)).toMatchObject({
      first: false,
      changed: false,
    });
  });

  it("masks unreported DAW capabilities and falls back when capability list is empty", () => {
    const before = meta({
      samplePaths: ["/kick.wav"],
      structure: structure([track("Vox")]),
    });
    const after = meta({
      tempo: "130",
      samplePaths: ["/snare.wav"],
      structure: structure([track("Vox"), track("Keys")]),
    });

    const masked = diffSave(before, after, ["tempo"]);
    expect(masked.structure).toBeNull();
    expect(masked.samples).toEqual({ added: [], removed: [] });
    expect(masked.colors).toBe(false);
    expect(masked.chips.map((c) => c.kind)).toEqual(["tempo"]);

    const fallback = diffSave(before, after, []);
    expect(fallback.chips.map((c) => c.kind)).toEqual([
      "tempo",
      "tracks",
      "samples",
      "samples",
    ]);
    expect(fallback.structure?.rows).toHaveLength(2);
    expect(fallback.colors).toBe(false);
  });

  it("treats null samplePaths and null structure as absent rather than empty arrays", () => {
    const withData = meta({
      samplePaths: ["/kick.wav", "/snare.wav"],
      structure: structure([track("Vox", ["Reverb"]), track("Bass")]),
    });
    const withoutData = meta({ samplePaths: null, structure: null });

    expect(sampleDelta(withoutData, withData)).toBeNull();
    expect(sampleDelta(withData, withoutData)).toBeNull();
    expect(
      structureFacet.compare(withoutData, withData, diffFormat())
    ).toBeNull();
    expect(
      structureFacet.compare(withData, withoutData, diffFormat())
    ).toBeNull();

    const lostMeta = diffSave(withData, withoutData, ABLETON);
    expect(lostMeta.changed).toBe(false);
    expect(lostMeta.chips).toEqual([]);
    expect(lostMeta.structure).toBeNull();
    expect(lostMeta.samples).toEqual({ added: [], removed: [] });

    const gainedMeta = diffSave(withoutData, withData, ABLETON);
    expect(gainedMeta.changed).toBe(false);
    expect(gainedMeta.chips).toEqual([]);
    expect(gainedMeta.samples).toEqual({ added: [], removed: [] });
    expect(gainedMeta.structure?.rows.map((r) => r.status)).toEqual([
      "same",
      "same",
    ]);
  });
});
