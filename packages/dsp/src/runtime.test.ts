import { describe, expect, test } from "bun:test";

import {
  ABI_VERSION,
  Dsp,
  DSP_FUNCTIONS,
  DspError,
  DspErrorCode,
  type DspExports,
  instantiate,
  instantiateSync,
} from "./runtime";

const bytes = await Bun.file(
  new URL("../pkg/dsp.wasm", import.meta.url)
).bytes();
const module = new WebAssembly.Module(bytes);

describe("the module's surface", () => {
  test("exports DSP_FUNCTIONS with matching arities, memory, zero imports, and ABI version", async () => {
    expect(WebAssembly.Module.imports(module)).toEqual([]);
    const { exports } = new WebAssembly.Instance(module, {});
    const exported = Object.fromEntries(
      Object.entries(exports).flatMap(([name, value]) =>
        typeof value === "function" ? [[name, value.length]] : []
      )
    );
    const listed = Object.fromEntries(
      DSP_FUNCTIONS.map(({ name, params }) => [name, params.length])
    );
    expect(exported).toEqual(listed);

    for (const source of [bytes, module]) {
      const dsp = await instantiate(source);
      expect(dsp.exports.memory).toBeInstanceOf(WebAssembly.Memory);
      expect(dsp.exports.dsp_abi_version()).toBe(ABI_VERSION);
    }
  });

  test("refuses a module on a mismatched ABI version", () => {
    const { exports } = instantiateSync(module);
    const other: DspExports = {
      ...exports,
      dsp_abi_version: () => ABI_VERSION + 1,
    };
    expect(() => new Dsp(other)).toThrow(`ABI ${ABI_VERSION + 1}`);
  });

  test("error codes match DspError in rust/src/error.rs", async () => {
    const source = await Bun.file(
      new URL("../rust/src/error.rs", import.meta.url)
    ).text();
    const body = /pub enum DspError \{([^}]*)\}/.exec(source)?.[1] ?? "";
    const rust = Object.fromEntries(
      [...body.matchAll(/^\s*(\w+) = (\d+),/gm)].map(([, name, code]) => [
        name,
        Number(code),
      ])
    );
    expect(rust).toEqual({ ...DspErrorCode });
  });
});

describe("memory & errors", () => {
  test("survives memory growth via fresh views and copies out with readF32/readU8", () => {
    const dsp = instantiateSync(module);
    dsp.withF32(4, (view, ptr) => {
      view.set([1, 2, 3, 4]);
      const before = dsp.exports.memory.buffer;
      dsp.withF32(16 * 1024 * 1024, (big) => big.fill(0.5));
      expect(dsp.exports.memory.buffer).not.toBe(before);
      expect(view.length).toBe(0);
      expect(dsp.readF32(ptr, 4)).toEqual(new Float32Array([1, 2, 3, 4]));
    });

    const f32Copy = dsp.withF32(3, (view, ptr) => {
      view.set([0.25, 0.5, 0.75]);
      return dsp.readF32(ptr, 3);
    });
    dsp.withF32(3, (view) => view.fill(0));
    expect(f32Copy).toEqual(new Float32Array([0.25, 0.5, 0.75]));

    const u8Copy = dsp.withU8(3, (view, ptr) => {
      view.set([1, 128, 255]);
      return dsp.readU8(ptr, 3);
    });
    dsp.withU8(3, (view) => view.fill(0));
    expect(u8Copy).toEqual(new Uint8Array([1, 128, 255]));
  });

  test("frees allocations without leaking and skips allocation for length 0", () => {
    const dsp = instantiateSync(module);
    dsp.withF32(1 << 20, () => undefined);
    const size = dsp.exports.memory.buffer.byteLength;
    for (let i = 0; i < 100; i++) dsp.withF32(1 << 20, () => undefined);
    expect(dsp.exports.memory.buffer.byteLength).toBe(size);

    let allocations = 0;
    const counting = new Dsp({
      ...dsp.exports,
      dsp_alloc: (len) => {
        allocations++;
        return dsp.exports.dsp_alloc(len);
      },
    });
    counting.withF32(0, (view, ptr) => {
      expect(view.length).toBe(0);
      expect(ptr).toBe(0);
    });
    expect(allocations).toBe(0);
  });

  test("rejects invalid allocation lengths", () => {
    const dsp = instantiateSync(module);
    for (const length of [-1, 1.5, Number.NaN, 2 ** 30]) {
      expect(() => dsp.withF32(length, () => undefined)).toThrow(RangeError);
    }
    expect(() => dsp.withU8(-1, () => undefined)).toThrow(RangeError);
  });

  test("surfaces OutOfMemory, BadArgument, check/nonZero errors, and ignores null free", () => {
    const dsp = instantiateSync(module);
    let oom: unknown;
    try {
      dsp.withF32(2 ** 30 - 1, () => undefined);
    } catch (thrown) {
      oom = thrown;
    }
    expect(oom).toBeInstanceOf(DspError);
    expect((oom as DspError).code).toBe(DspErrorCode.OutOfMemory);

    expect(dsp.exports.dsp_alloc(0)).toBe(0);
    expect(dsp.exports.dsp_last_error()).toBe(DspErrorCode.BadArgument);
    expect(() => dsp.nonZero(dsp.exports.dsp_alloc(0), "dsp_alloc")).toThrow(
      "dsp_alloc failed: BadArgument (2)"
    );
    expect(() => dsp.check(DspErrorCode.None, "push")).not.toThrow();
    expect(() => dsp.check(DspErrorCode.BadHandle, "push")).toThrow(
      new DspError(DspErrorCode.BadHandle, "push")
    );
    expect(() => dsp.exports.dsp_free(0, 16)).not.toThrow();
  });
});
