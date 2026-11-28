import { expect, test } from "bun:test";

import { dspWasmUrl, loadDsp } from "./host/bun";
import { ABI_VERSION } from "./runtime";

test("loads pkg/dsp.wasm on the expected ABI with isolated memory per instance", async () => {
  expect(await Bun.file(dspWasmUrl).exists()).toBe(true);
  const [a, b] = await Promise.all([loadDsp(), loadDsp()]);
  expect(a.exports.dsp_abi_version()).toBe(ABI_VERSION);
  expect(a.exports.memory).not.toBe(b.exports.memory);
});
