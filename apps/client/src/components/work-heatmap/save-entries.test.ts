import { beforeEach, describe, expect, it, mock } from "bun:test";
import type { ProjectSave } from "@workspace/api/api";
import type { DiffChip } from "@workspace/session-diff";
import type { Formatters } from "@workspace/ui/lib/formatters";

const realSessionDiff = await import("@workspace/session-diff");
const diffSavesSpy = mock(realSessionDiff.diffSaves);

mock.module("@workspace/session-diff", () => ({
  ...realSessionDiff,
  diffSaves: diffSavesSpy,
}));

const { saveEntries } = await import("./save-entries");

const format = {
  timeZone: "UTC",
  tempo: (bpm: number) => `${bpm} BPM`,
  key: (root: string, scale?: string | null) =>
    scale ? `${root} ${scale}` : root,
} as unknown as Formatters;

const makeSave = (overrides: Partial<ProjectSave> = {}): ProjectSave =>
  ({
    id: 1,
    sessionId: 10,
    projectId: 7,
    fileUpdatedAt: "2026-05-01T10:00:00.000Z",
    createdAt: "2026-05-01T10:00:00.000Z",
    updatedAt: "2026-05-01T10:00:00.000Z",
    machineName: "Studio Mac",
    source: "scan",
    fingerprint: null,
    branchId: null,
    commitSha: null,
    session: {
      id: 10,
      name: "Mix v2",
      trackId: 3,
      trackTitle: "Track 1",
    },
    ...overrides,
  }) as unknown as ProjectSave;

beforeEach(() => {
  diffSavesSpy.mockClear();
});

describe("saveEntries", () => {
  it("uses server-computed chips without running diffSaves when chips is present", () => {
    const serverChips: DiffChip[] = [
      { kind: "tempo", label: "120 → 128 BPM", from: "120", to: "128" },
    ];
    const entries = saveEntries([makeSave({ chips: serverChips })], 7, format);

    expect(diffSavesSpy).not.toHaveBeenCalled();
    expect(entries).toHaveLength(1);
    expect(entries[0]!.chips).toEqual(serverChips);
    expect(entries[0]!.title).toBe("Mix v2");
  });

  it("uses empty server-computed chips array without falling back to diffSaves", () => {
    const entries = saveEntries(
      [
        makeSave({
          chips: [],
          meta: {
            tempo: "120",
            timeSignature: null,
            rootNote: null,
            scale: null,
            tracksCount: null,
            scenesCount: null,
            dawVersion: null,
            samplePaths: null,
            structure: null,
          },
          previousMeta: null,
        }),
      ],
      7,
      format
    );

    expect(diffSavesSpy).not.toHaveBeenCalled();
    expect(entries[0]!.chips).toEqual([]);
  });

  it("falls back to diffSaves only when chips is absent and meta exists", () => {
    const meta = {
      tempo: "128",
      timeSignature: null,
      rootNote: null,
      scale: null,
      tracksCount: null,
      scenesCount: null,
      dawVersion: null,
      samplePaths: null,
      structure: null,
    };
    const previousMeta = { ...meta, tempo: "120" };

    const entries = saveEntries([makeSave({ meta, previousMeta })], 7, format);

    expect(diffSavesSpy).toHaveBeenCalledTimes(1);
    expect(entries[0]!.chips).toEqual(
      realSessionDiff.diffSaves(previousMeta, meta, undefined, format)
    );
  });

  it("returns empty chips when both chips and meta are absent", () => {
    const entries = saveEntries([makeSave()], 7, format);

    expect(diffSavesSpy).not.toHaveBeenCalled();
    expect(entries[0]!.chips).toEqual([]);
  });
});
