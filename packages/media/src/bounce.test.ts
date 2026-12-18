import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import path from "node:path";
import {
  type BounceFile,
  bounceNameOf,
  groupBounces,
  preferredFirst,
} from "./bounce.js";
import { isLosslessName, LOSSLESS_EXTENSIONS } from "./lossless.js";

const MIN = 60 * 1000;

const file = (
  path: string,
  atMinutes: number,
  size = 1000,
  machine?: string
): BounceFile => ({ path, mtimeMs: atMinutes * MIN, size, machine });

const paths = (runs: BounceFile[][]) =>
  runs
    .map((run) => run.map((f) => f.path))
    .sort((a, b) => a[0]!.localeCompare(b[0]!));

const group = (files: BounceFile[], windowMs = 2 * MIN) =>
  groupBounces(files, windowMs, (f) => f);

describe("isLosslessName", () => {
  test("recognizes lossless extensions case-insensitively and rejects lossy or extensionless names", () => {
    for (const ext of LOSSLESS_EXTENSIONS) {
      expect(isLosslessName(`Song${ext}`)).toBe(true);
      expect(isLosslessName(`SONG${ext.toUpperCase()}`)).toBe(true);
    }
    expect(isLosslessName("Song.mp3")).toBe(false);
    expect(isLosslessName("Song.m4a")).toBe(false);
    expect(isLosslessName("wav")).toBe(false);
  });
});

describe("bounceNameOf", () => {
  test("splits POSIX, Windows, bare, and dotted paths while preserving folder case", () => {
    expect(bounceNameOf("/Music/MIXES/song v1.2.WAV")).toEqual({
      folder: "/Music/MIXES/",
      stem: "song v1.2",
    });
    expect(bounceNameOf("C:\\Music\\Mixes\\Song.mp3")).toEqual({
      folder: "C:\\Music\\Mixes\\",
      stem: "song",
    });
    expect(bounceNameOf("Song.wav")).toEqual({ folder: "", stem: "song" });
  });

  test("returns null without an extension or stem", () => {
    expect(bounceNameOf("/m/Song")).toBeNull();
    expect(bounceNameOf("/m/.wav")).toBeNull();
  });
});

describe("groupBounces", () => {
  test("groups matching stems case-insensitively within chained window and splits beyond it", () => {
    const chained = group([
      file("/m/song.wav", 0),
      file("/m/SONG.mp3", 2),
      file("/m/Song.flac", 4),
    ]);
    expect(chained).toHaveLength(1);

    const split = group([file("/m/Song.wav", 0), file("/m/Song.mp3", 2.5)]);
    expect(split).toHaveLength(2);
  });

  test("splits later re-exports and duplicate paths within the same window into separate runs", () => {
    const later = group([
      file("/m/Song.wav", 0),
      file("/m/Song.mp3", 1),
      file("/m/Song.wav", 300),
      file("/m/Song.mp3", 301),
    ]);
    expect(later).toHaveLength(2);

    const repeated = group([
      file("/m/Song.wav", 0),
      file("/m/Song.mp3", 0.5),
      file("/m/SONG.WAV", 1),
    ]);
    expect(paths(repeated)).toEqual([
      ["/m/Song.wav", "/m/Song.mp3"],
      ["/m/SONG.WAV"],
    ]);
  });

  test("separates distinct folders, folder cases, path separators, and machines", () => {
    expect(
      group([file("/m/Song.wav", 0), file("/M/Song.mp3", 0)])
    ).toHaveLength(2);
    expect(
      group([file("C:\\m\\Song.wav", 0), file("C:/m/Song.mp3", 1)])
    ).toHaveLength(2);
    expect(
      group([
        file("/m/Song.wav", 0, 1, "laptop"),
        file("/m/Song.mp3", 0, 1, "studio"),
      ])
    ).toHaveLength(2);
  });

  test("drops extensionless files, orders runs by mtime then path, and returns caller items", () => {
    expect(group([file("/m/Song", 0), file("/m/Song.wav", 0)])).toHaveLength(1);

    const runs = group([
      file("/m/Song.mp3", 1),
      file("/m/Song.flac", 0),
      file("/m/Song.aif", 0),
    ]);
    expect(runs[0]!.map((f) => f.path)).toEqual([
      "/m/Song.aif",
      "/m/Song.flac",
      "/m/Song.mp3",
    ]);

    type Row = { id: number; f: BounceFile };
    const [run] = groupBounces(
      [
        { id: 1, f: file("/m/Song.wav", 0) },
        { id: 2, f: file("/m/Song.mp3", 0) },
      ] as Row[],
      2 * MIN,
      (row) => row.f
    );
    expect(run!.map((row) => row.id)).toEqual([2, 1]);
  });
});

describe("preferredFirst", () => {
  const sorted = (
    order: Parameters<typeof preferredFirst>[0],
    files: BounceFile[]
  ) =>
    [...files]
      .sort(preferredFirst(order, (f: BounceFile) => f))
      .map((f) => f.path);

  test("largest prefers size, then lossless, then plain-string path", () => {
    expect(
      sorted("largest", [
        file("/m/a.mp3", 0, 10),
        file("/m/a.flac", 0, 10),
        file("/m/b.wav", 0, 500),
        file("/m/B.wav", 0, 500),
      ])
    ).toEqual(["/m/B.wav", "/m/b.wav", "/m/a.flac", "/m/a.mp3"]);
  });

  test("smallest prefers smaller size, then lossless, then path", () => {
    expect(
      sorted("smallest", [
        file("/m/a.wav", 0, 500),
        file("/m/c.mp3", 0, 10),
        file("/m/b.mp3", 0, 10),
        file("/m/d.flac", 0, 10),
      ])
    ).toEqual(["/m/d.flac", "/m/b.mp3", "/m/c.mp3", "/m/a.wav"]);
  });

  test("lossless prefers lossless regardless of size, then larger, then path", () => {
    expect(
      sorted("lossless", [
        file("/m/a.mp3", 0, 900),
        file("/m/c.wav", 0, 10),
        file("/m/b.flac", 0, 10),
        file("/m/a.aif", 0, 5),
      ])
    ).toEqual(["/m/b.flac", "/m/c.wav", "/m/a.aif", "/m/a.mp3"]);
  });

  test("stays in parity with dit-projammr LOSSLESS_EXTENSIONS", () => {
    const rustRules = readFileSync(
      path.resolve(
        import.meta.dirname,
        "../../dit/crates/dit-projammr/src/daemon/renders/rules.rs"
      ),
      "utf8"
    );
    const match =
      /const LOSSLESS_EXTENSIONS:\s*\[&str;\s*\d+\]\s*=\s*\[([^\]]+)\];/.exec(
        rustRules
      );
    expect(match).not.toBeNull();
    const rustExts = [...match![1]!.matchAll(/"([^"]+)"/g)].map(
      (m) => `.${m[1]}`
    );
    expect([...rustExts].sort()).toEqual([...LOSSLESS_EXTENSIONS].sort());
  });
});
