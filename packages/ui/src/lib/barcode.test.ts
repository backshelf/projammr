import { describe, expect, it } from "bun:test";

import {
  encodeBarcode,
  encodeCode128,
  encodeEan13,
  encodeUpcA,
  gs1CheckDigit,
  isValidEan13,
  isValidUpcA,
} from "./barcode";

describe("barcode encoders", () => {
  it("computes and validates GS1 UPC-A and EAN-13 check digits", () => {
    // Known valid UPC-A (036000291452) and EAN-13 (4006381333931)
    expect(gs1CheckDigit("03600029145")).toBe(2);
    expect(isValidUpcA("036000291452")).toBe(true);
    expect(isValidUpcA("036000291453")).toBe(false);

    expect(gs1CheckDigit("400638133393")).toBe(1);
    expect(isValidEan13("4006381333931")).toBe(true);
    expect(isValidEan13("4006381333932")).toBe(false);
  });

  it("encodes UPC-A into 95 modules with merged contiguous runs and guard markers", () => {
    const upc = encodeUpcA("036000291452");
    expect(upc.symbology).toBe("UPC-A");
    expect(upc.totalModules).toBe(95);
    expect(upc.display).toBe("0 36000 29145 2");
    // Start guard: 101 -> runs at [0, len 1] and [2, len 1]
    expect(upc.runs[0]).toEqual({ start: 0, len: 1, isGuard: true });
    expect(upc.runs[1]).toEqual({ start: 2, len: 1, isGuard: true });
    // End guard ends at module 95
    const last = upc.runs.at(-1)!;
    expect(last.start + last.len).toBe(95);
    expect(last.isGuard).toBe(true);
    // No adjacent runs (all contiguous 1s merged)
    for (let i = 1; i < upc.runs.length; i++) {
      const prev = upc.runs[i - 1]!;
      const curr = upc.runs[i]!;
      expect(curr.start).toBeGreaterThan(prev.start + prev.len);
    }
  });

  it("encodes EAN-13 into 95 modules with valid parity and formatting", () => {
    const ean = encodeEan13("4006381333931");
    expect(ean.symbology).toBe("EAN-13");
    expect(ean.totalModules).toBe(95);
    expect(ean.display).toBe("4 006381 333931");
    expect(ean.runs[0]).toEqual({ start: 0, len: 1, isGuard: true });
    expect(ean.runs.at(-1)!.start + ean.runs.at(-1)!.len).toBe(95);
  });

  it("encodes ISRC and catalogue strings in Code-128B with deterministic length", () => {
    const isrc = encodeCode128("USRC17607839");
    expect(isrc.symbology).toBe("CODE-128");
    expect(isrc.value).toBe("USRC17607839");
    // Start (11) + 12 chars (132) + check (11) + stop (13) = 167 modules
    expect(isrc.totalModules).toBe(11 + 12 * 11 + 11 + 13);
    // Stop pattern ends with 11 (2 modules)
    const last = isrc.runs.at(-1)!;
    expect(last.start + last.len).toBe(isrc.totalModules);
    expect(last.len).toBe(2);
  });

  it("auto-selects UPC-A, EAN-13, or Code-128 cleanly", () => {
    expect(encodeBarcode("036000291452").symbology).toBe("UPC-A");
    expect(encodeBarcode("4006381333931").symbology).toBe("EAN-13");
    expect(encodeBarcode("US-RC1-76-07839").symbology).toBe("CODE-128");
    expect(encodeBarcode("PRJ-0042").symbology).toBe("CODE-128");
    // Invalid 12-digit check digit gracefully falls back to Code-128
    expect(encodeBarcode("123456789013").symbology).toBe("CODE-128");
  });
});
