import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { changelogSection, verifyTag } from "./verify-tag";

const changelog = `# Changelog

## [Unreleased]

- Not yet.

## [1.0.0] - 2026-10-01

### Added

- Something.
- Another thing.

## [1.0.0-rc.1] - 2026-09-20

- A candidate.

## [0.9.0] - 2026-01-01

- Older.

[Unreleased]: https://github.com/o/r/compare/v1.0.0...HEAD
[1.0.0]: https://github.com/o/r/compare/v0.9.0...v1.0.0
`;

describe("changelogSection", () => {
  test("extracts exact version sections across LF/CRLF and stops at link references", () => {
    expect(changelogSection(changelog, "1.0.0")).toBe(
      "### Added\n\n- Something.\n- Another thing."
    );
    expect(changelogSection(changelog, "1.0.0-rc.1")).toBe("- A candidate.");
    expect(changelogSection(changelog, "0.9.0")).toBe("- Older.");
    expect(changelogSection(changelog.replaceAll("\n", "\r\n"), "1.0.0")).toBe(
      "### Added\n\n- Something.\n- Another thing."
    );
    expect(changelogSection(changelog, "2.0.0")).toBeNull();
    expect(changelogSection(changelog, "Unreleased")).toBeNull();
  });
});

describe("verifyTag", () => {
  const dirs: string[] = [];
  afterEach(() => {
    for (const dir of dirs.splice(0))
      rmSync(dir, { recursive: true, force: true });
  });

  function root(version: string, text = changelog): string {
    const dir = mkdtempSync(join(tmpdir(), "verify-tag-"));
    dirs.push(dir);
    writeFileSync(
      join(dir, "package.json"),
      `{\n  "name": "root",\n  "version": "${version}"\n}\n`
    );
    writeFileSync(join(dir, "CHANGELOG.md"), text);
    return dir;
  }

  test("accepts matching stable and prerelease tags with their changelog notes", () => {
    expect(verifyTag(root("1.0.0"), "v1.0.0")).toEqual({
      version: "1.0.0",
      prerelease: false,
      notes: "### Added\n\n- Something.\n- Another thing.",
    });
    expect(verifyTag(root("1.0.0-rc.1"), "v1.0.0-rc.1")).toEqual({
      version: "1.0.0-rc.1",
      prerelease: true,
      notes: "- A candidate.",
    });
  });

  test("refuses malformed tags, version mismatches, and missing or empty changelog sections", () => {
    for (const badTag of ["1.0.0", "v1.0", "v1.0.0-beta.1", "vv1.0.0"]) {
      expect(() => verifyTag(root("1.0.0"), badTag)).toThrow("is not v<x.y.z");
    }
    expect(() => verifyTag(root("1.0.0"), "v0.9.0")).toThrow(
      "does not match the version 1.0.0"
    );
    expect(() => verifyTag(root("2.0.0"), "v2.0.0")).toThrow(
      "has no `## [2.0.0] - ` section"
    );
    const empty =
      "## [1.0.0] - 2026-10-01\n\n## [0.9.0] - 2026-01-01\n\n- Old.\n";
    expect(() => verifyTag(root("1.0.0", empty), "v1.0.0")).toThrow("is empty");
  });
});
