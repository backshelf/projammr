import type { SessionSave } from "@workspace/api/api";
import { describe, expect, it } from "bun:test";
import { latestSaveInfo, saveBefore } from "./save-before";

const save = (
  id: number,
  fileUpdatedAt: string,
  machineName: string | null = null
): SessionSave => ({
  id,
  createdAt: fileUpdatedAt,
  updatedAt: fileUpdatedAt,
  sessionId: 1,
  projectId: 1,
  fileUpdatedAt,
  fingerprint: null,
  machineName,
  machineId: null,
  source: "scan",
  meta: null,
  hash: null,
  xmlHash: null,
  tree: null,
  side: null,
  raw: null,
  viewOnly: false,
  unreadable: false,
  contentState: "none",
  branchId: null,
  branch: null,
});

const LATEST = save(3, "2026-09-18T12:47:00.000Z", "Studio Mac");
const MIDDLE = save(2, "2026-09-14T10:57:00.000Z", "Laptop");
const OLDEST = save(1, "2026-09-11T12:08:00.000Z", "Laptop");

describe("saveBefore", () => {
  it("skips the current file's save regardless of timestamp offset formatting", () => {
    expect(
      saveBefore([LATEST, MIDDLE, OLDEST], "2026-09-18T12:47:00.000Z")
    ).toBe(MIDDLE);
    expect(saveBefore([LATEST, MIDDLE], "2026-09-18T22:47:00+10:00")).toBe(
      MIDDLE
    );
  });

  it("returns newest save when current is unrecorded, and undefined at first save or null file", () => {
    expect(saveBefore([LATEST, MIDDLE], "2026-09-19T08:00:00.000Z")).toBe(
      LATEST
    );
    expect(saveBefore([OLDEST], "2026-09-11T12:08:00.000Z")).toBeUndefined();
    expect(saveBefore([LATEST, MIDDLE], null)).toBeUndefined();
  });
});

describe("latestSaveInfo", () => {
  it("prefers local file fields when present and falls back to the newest dit save otherwise", () => {
    expect(
      latestSaveInfo(
        {
          localFileUpdatedAt: "2026-09-19T08:00:00.000Z",
          localFileMachineName: "Booth Mac",
        },
        [LATEST, MIDDLE]
      )
    ).toEqual({
      savedAt: "2026-09-19T08:00:00.000Z",
      machineName: "Booth Mac",
      previous: LATEST,
    });

    expect(
      latestSaveInfo({ localFileUpdatedAt: null, localFileMachineName: null }, [
        LATEST,
        MIDDLE,
        OLDEST,
      ])
    ).toEqual({
      savedAt: LATEST.fileUpdatedAt,
      machineName: "Studio Mac",
      previous: MIDDLE,
    });

    expect(
      latestSaveInfo(
        { localFileUpdatedAt: null, localFileMachineName: null },
        []
      )
    ).toEqual({
      savedAt: null,
      machineName: null,
      previous: undefined,
    });
  });
});
