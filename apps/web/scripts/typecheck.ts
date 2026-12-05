#!/usr/bin/env bun
// Type-checks the site with `tsc` and `@astrojs/ts-content-mapper`, the mapper
// that lets TypeScript 7.1 read `.astro` files (`bun run typecheck`).
//
// The mapper hands tsc every `.astro` file in the program, Astro's and
// Starlight's own components in `node_modules` included, and those are not
// declaration files, so `skipLibCheck` does not cover them. Their diagnostics
// are the library's, not ours: this applies `skipLibCheck`'s rule to them,
// counting them on one line and failing only on a diagnostic in this package's
// own files (or any unanchored global compiler/stderr error).

const FILE_DIAGNOSTIC = /^([^\r\n]+?)\(\d+,\d+\):\s/;

/**
 * Splits `tsc --pretty false` output into diagnostic blocks. Any non-empty line
 * starting in column 0 begins a new block (so unanchored global errors such as
 * `error TS5023:` or stderr crashes are never swallowed as continuations of a
 * preceding `node_modules` diagnostic), while indented lines continue the
 * current block.
 */
export function parseDiagnosticBlocks(output: string): string[] {
  const blocks: string[] = [];
  for (const raw of output.replaceAll("\r\n", "\n").split("\n")) {
    if (!raw.trim()) continue;
    if (/^\s/.test(raw) && blocks.length > 0) {
      blocks[blocks.length - 1] += "\n" + raw;
    } else {
      blocks.push(raw);
    }
  }
  return blocks;
}

/** True only for a file-anchored diagnostic whose path lives inside `node_modules/`. */
export function isLibraryDiagnostic(block: string): boolean {
  const firstLine = block.split("\n", 1)[0] ?? "";
  const match = FILE_DIAGNOSTIC.exec(firstLine);
  if (!match?.[1]) return false;
  const normalized = match[1].replaceAll("\\", "/");
  return /(^|\/)node_modules\//.test(normalized);
}

export function classifyDiagnostics(output: string): {
  own: string[];
  library: number;
  total: number;
} {
  const blocks = parseDiagnosticBlocks(output);
  const own = blocks.filter((block) => !isLibraryDiagnostic(block));
  return { own, library: blocks.length - own.length, total: blocks.length };
}

export function typecheckExitCode(
  tscExitCode: number,
  result: { own: string[]; total: number }
): number {
  return result.own.length > 0 || (tscExitCode !== 0 && result.total === 0)
    ? 1
    : 0;
}

if (import.meta.main) {
  const tsc = Bun.spawnSync(
    ["tsc", "--noEmit", "--runExternalCode", "--pretty", "false"],
    { cwd: import.meta.dir + "/..", stdout: "pipe", stderr: "pipe" }
  );
  const output = tsc.stdout.toString() + "\n" + tsc.stderr.toString();
  const result = classifyDiagnostics(output);

  if (result.own.length > 0) console.log(result.own.join("\n"));
  if (result.library > 0) {
    console.log(
      `${result.library} diagnostic(s) inside node_modules skipped, as skipLibCheck would.`
    );
  }
  process.exit(typecheckExitCode(tsc.exitCode, result));
}
