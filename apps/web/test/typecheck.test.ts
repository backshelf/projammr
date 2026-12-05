import { describe, expect, it } from "bun:test";

import {
  classifyDiagnostics,
  isLibraryDiagnostic,
  parseDiagnosticBlocks,
  typecheckExitCode,
} from "../scripts/typecheck";

describe("apps/web typecheck diagnostic filtering (web-e2e-and-infra-01)", () => {
  it("keeps unanchored global TS and stderr errors after node_modules diagnostics", () => {
    const output = [
      "node_modules/@astrojs/starlight/components/Page.astro(12,3): error TS2322: Type 'string' is not assignable to type 'number'.",
      "  Property 'x' is missing in type 'A'.",
      "error TS5023: Unknown compiler option '--bogus'.",
      "Fatal mapper crash on stderr",
    ].join("\n");

    const blocks = parseDiagnosticBlocks(output);
    expect(blocks).toHaveLength(3);
    expect(isLibraryDiagnostic(blocks[0]!)).toBe(true);
    expect(isLibraryDiagnostic(blocks[1]!)).toBe(false);
    expect(isLibraryDiagnostic(blocks[2]!)).toBe(false);

    const classified = classifyDiagnostics(output);
    expect(classified.library).toBe(1);
    expect(classified.own).toEqual([
      "error TS5023: Unknown compiler option '--bogus'.",
      "Fatal mapper crash on stderr",
    ]);
    expect(typecheckExitCode(2, classified)).toBe(1);
  });

  it("handles Windows backslash paths and reports package-owned diagnostics", () => {
    const output = [
      "..\\..\\node_modules\\@astrojs\\starlight\\index.astro(4,1): error TS2304: Cannot find name 'Foo'.",
      "  Indented detail line.",
      "src\\pages\\index.astro(18,7): error TS2322: Bad prop.",
      "  Expected 'string', received 'number'.",
    ].join("\r\n");

    const classified = classifyDiagnostics(output);
    expect(classified.library).toBe(1);
    expect(classified.own).toEqual([
      "src\\pages\\index.astro(18,7): error TS2322: Bad prop.\n  Expected 'string', received 'number'.",
    ]);
    expect(typecheckExitCode(2, classified)).toBe(1);
  });

  it("passes when only node_modules diagnostics exist, and fails on silent non-zero exit", () => {
    const libOnly = classifyDiagnostics(
      "node_modules/astro/components/Head.astro(1,1): error TS1005: ';' expected."
    );
    expect(libOnly.own).toEqual([]);
    expect(libOnly.library).toBe(1);
    expect(typecheckExitCode(2, libOnly)).toBe(0);

    const empty = classifyDiagnostics("");
    expect(typecheckExitCode(1, empty)).toBe(1);
    expect(typecheckExitCode(0, empty)).toBe(0);
  });
});
