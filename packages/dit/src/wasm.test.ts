import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";

import { buildPack } from "./test-pack";
import {
  ABI_VERSION,
  DitError,
  DitErrorCode,
  compileDit,
  loadDit,
} from "./wasm";

const enc = new TextEncoder();

const XML =
  '<?xml version="1.0" encoding="UTF-8"?><Ableton><LiveSet/></Ableton>';

describe("loadDit", () => {
  test("caches the compiled module while isolating each instance and its memory", () => {
    expect(compileDit()).toBe(compileDit());
    const a = loadDit();
    const b = loadDit();
    expect(a.exports).not.toBe(b.exports);
    expect(a.exports.memory).not.toBe(b.exports.memory);
  });

  test("matches the crate's ABI_VERSION constant", () => {
    const source = readFileSync(
      new URL("../crates/dit-wasm/src/lib.rs", import.meta.url),
      "utf8"
    );
    const match = /pub const ABI_VERSION: u32 = (\d+);/.exec(source);
    expect(Number(match?.[1])).toBe(ABI_VERSION);
    expect(loadDit().exports.dit_abi_version()).toBe(ABI_VERSION);
  });
});

describe("Dit.parse", () => {
  test("reads metadata from a real Ableton fixture", () => {
    const als = readFileSync(
      new URL(
        "../crates/dit-daw-ableton/fixtures/Contract Fixtures Project/Arranged Set.als",
        import.meta.url
      )
    );
    const meta = loadDit().parse("ableton", Bun.gunzipSync(als));
    expect(meta.tempo).not.toBeNull();
    expect(meta.tracksCount).toBeGreaterThan(0);
    expect(meta.structure?.tracks.length).toBeGreaterThan(0);
  });

  test("throws Malformed DitError for invalid input", () => {
    const error = catchError(() =>
      loadDit().parse("ableton", enc.encode("not xml at all"))
    );
    expect(error).toBeInstanceOf(DitError);
    expect((error as DitError).code).toBe(DitErrorCode.Malformed);
  });
});

describe("Dit.materialise", () => {
  test("rebuilds a document from single and multiple leaves in order", () => {
    const single = buildPack([XML]);
    expect(
      new TextDecoder().decode(
        loadDit().materialise(
          "ableton",
          single.pack,
          single.treeId,
          single.sideId
        )
      )
    ).toBe(XML);

    const multi = buildPack([XML.slice(0, 40), XML.slice(40)]);
    expect(
      new TextDecoder().decode(
        loadDit().materialise("ableton", multi.pack, multi.treeId, multi.sideId)
      )
    ).toBe(XML);
  });

  test("throws Corrupt DitError when a body byte is flipped", () => {
    const { pack, treeId, sideId } = buildPack([XML]);
    pack.set([(pack[40] ?? 0) ^ 0xff], 40);
    const error = catchError(() =>
      loadDit().materialise("ableton", pack, treeId, sideId)
    );
    expect(error).toBeInstanceOf(DitError);
    expect((error as DitError).code).toBe(DitErrorCode.Corrupt);
  });
});

function catchError(fn: () => unknown): unknown {
  try {
    fn();
  } catch (error) {
    return error;
  }
  throw new Error("expected a throw");
}
