import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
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

  function write(dir: string, file: string, text: string) {
    mkdirSync(join(dir, file, ".."), { recursive: true });
    writeFileSync(join(dir, file), text);
  }

  function root(
    version: string,
    text = changelog,
    opts?: { omit?: string; drift?: { file: string; version: string } }
  ): string {
    const dir = mkdtempSync(join(tmpdir(), "verify-tag-"));
    dirs.push(dir);
    write(
      dir,
      "package.json",
      `{\n  "name": "root",\n  "version": "${version}",\n  "workspaces": ["packages/*"]\n}\n`
    );
    write(dir, "CHANGELOG.md", text);
    const vFor = (file: string) =>
      opts?.drift?.file === file ? opts.drift.version : version;
    const files: [string, string][] = [
      [
        "packages/a/package.json",
        `{\n  "name": "a",\n  "version": "${vFor("packages/a/package.json")}"\n}\n`,
      ],
      [
        "packages/dsp/rust/Cargo.toml",
        `[package]\nname = "projammr_dsp"\nversion = "${vFor("packages/dsp/rust/Cargo.toml")}"\n`,
      ],
      [
        "packages/dsp/rust/Cargo.lock",
        `[[package]]\nname = "projammr_dsp"\nversion = "${vFor("packages/dsp/rust/Cargo.lock")}"\n`,
      ],
      [
        "packages/dit/Cargo.toml",
        `[workspace.package]\nversion = "${vFor("packages/dit/Cargo.toml")}"\n`,
      ],
      [
        "packages/dit/Cargo.lock",
        `[[package]]\nname = "dit-core"\nversion = "${vFor("packages/dit/Cargo.lock")}"\n`,
      ],
      [
        "apps/dit-app/src-tauri/Cargo.toml",
        `[package]\nname = "dit-app"\nversion = "${vFor("apps/dit-app/src-tauri/Cargo.toml")}"\n`,
      ],
      [
        "apps/dit-app/src-tauri/Cargo.lock",
        `[[package]]\nname = "dit-app"\nversion = "${vFor("apps/dit-app/src-tauri/Cargo.lock")}"\n`,
      ],
      [
        "bun.lock",
        `{\n  "workspaces": {\n    "packages/a": {\n      "name": "a",\n      "version": "${vFor("bun.lock")}",\n    },\n  },\n}\n`,
      ],
    ];
    for (const [file, content] of files) {
      if (opts?.omit === file) continue;
      write(dir, file, content);
    }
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

  test("refuses malformed tags, version mismatches, drifted manifests, missing manifests, and missing or empty changelog sections", () => {
    for (const badTag of ["1.0.0", "v1.0", "v1.0.0-beta.1", "vv1.0.0"]) {
      expect(() => verifyTag(root("1.0.0"), badTag)).toThrow("is not v<x.y.z");
    }
    expect(() => verifyTag(root("1.0.0"), "v0.9.0")).toThrow(
      "does not match the version 1.0.0"
    );
    expect(() =>
      verifyTag(
        root("1.0.0", changelog, {
          drift: { file: "packages/dit/Cargo.toml", version: "0.9.0" },
        }),
        "v1.0.0"
      )
    ).toThrow("packages/dit/Cargo.toml");
    expect(() =>
      verifyTag(
        root("1.0.0", changelog, { omit: "packages/dsp/rust/Cargo.toml" }),
        "v1.0.0"
      )
    ).toThrow(
      "Expected versioned manifest is missing: packages/dsp/rust/Cargo.toml"
    );
    expect(() => verifyTag(root("2.0.0"), "v2.0.0")).toThrow(
      "has no `## [2.0.0] - ` section"
    );
    const empty =
      "## [1.0.0] - 2026-10-01\n\n## [0.9.0] - 2026-01-01\n\n- Old.\n";
    expect(() => verifyTag(root("1.0.0", empty), "v1.0.0")).toThrow("is empty");
  });
});
