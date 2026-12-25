import { afterEach, describe, expect, test } from "bun:test";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  hasUnreleasedSection,
  parseReleaseVersion,
  release,
  rewriteChangelog,
} from "./release";

const changelog = `# Changelog

## [Unreleased]

### Added

- Something.

## [0.9.0] - 2026-01-01

- Older.

[Unreleased]: https://github.com/o/r/compare/v0.9.0...HEAD
[0.9.0]: https://github.com/o/r/releases/tag/v0.9.0
`;

describe("parseReleaseVersion", () => {
  test("accepts semver and rc versions and refuses malformed inputs", () => {
    for (const valid of ["1.0.0", "1.0.0-rc.1", "12.30.4-rc.12"]) {
      expect(parseReleaseVersion(valid)).toEqual({ version: valid });
    }
    for (const invalid of [
      undefined,
      "",
      "1.0",
      "v1.0.0",
      "1.0.0-beta.1",
      "1.0.0-rc",
    ]) {
      expect(parseReleaseVersion(invalid)).toHaveProperty("error");
    }
  });
});

describe("rewriteChangelog", () => {
  test("dates Unreleased, updates compare links, and handles CRLF and linkless changelogs", () => {
    const out = rewriteChangelog(changelog, "1.0.0", "2026-10-01");
    expect(out).toContain(
      "## [Unreleased]\n\n## [1.0.0] - 2026-10-01\n\n### Added\n\n- Something."
    );
    expect(out).toContain(
      "[Unreleased]: https://github.com/o/r/compare/v1.0.0...HEAD\n[1.0.0]: https://github.com/o/r/compare/v0.9.0...v1.0.0\n[0.9.0]:"
    );

    const crlf = changelog.replaceAll("\n", "\r\n");
    expect(hasUnreleasedSection(crlf)).toBe(true);
    expect(rewriteChangelog(crlf, "1.0.0", "2026-10-01")).toContain(
      "## [1.0.0] - 2026-10-01"
    );

    expect(
      rewriteChangelog("## [Unreleased]\n\n- A.\n", "1.0.0", "2026-10-01")
    ).toBe("## [Unreleased]\n\n## [1.0.0] - 2026-10-01\n\n- A.\n");
  });
});

describe("release", () => {
  const dirs: string[] = [];
  afterEach(() => {
    for (const dir of dirs.splice(0))
      rmSync(dir, { recursive: true, force: true });
  });

  function repo(): string {
    const dir = mkdtempSync(join(tmpdir(), "release-"));
    dirs.push(dir);
    const run = (...args: string[]) => {
      const r = Bun.spawnSync(["git", ...args], { cwd: dir });
      expect(r.exitCode).toBe(0);
    };
    run("init", "-q", "-b", "main");
    run("config", "user.email", "t@example.com");
    run("config", "user.name", "T");
    run("config", "commit.gpgsign", "false");
    run("config", "tag.gpgsign", "false");
    const write = (file: string, text: string) => {
      mkdirSync(join(dir, file, ".."), { recursive: true });
      writeFileSync(join(dir, file), text);
    };
    write(
      "package.json",
      `{\n  "name": "root",\n  "version": "0.9.0",\n  "workspaces": [\n    "packages/*"\n  ]\n}\n`
    );
    write(
      "packages/a/package.json",
      `{\n  "name": "a",\n  "version": "0.9.0"\n}\n`
    );
    write(
      "packages/dsp/rust/Cargo.toml",
      `[package]\nname = "projammr_dsp"\nversion = "0.9.0"\n`
    );
    write(
      "packages/dsp/rust/Cargo.lock",
      `[[package]]\nname = "projammr_dsp"\nversion = "0.9.0"\n`
    );
    write("Cargo.toml", `[workspace.package]\nversion = "0.9.0"\n`);
    write(
      "Cargo.lock",
      `[[package]]\nname = "projammr-desktop"\nversion = "0.9.0"\n`
    );
    write(
      "bun.lock",
      `{\n  "workspaces": {\n    "packages/a": {\n      "name": "a",\n      "version": "0.9.0",\n    },\n  },\n}\n`
    );
    write("CHANGELOG.md", changelog);
    run("add", "-A");
    run("commit", "-q", "-m", "init");
    return dir;
  }

  const git = (dir: string, ...args: string[]) =>
    Bun.spawnSync(["git", ...args], { cwd: dir })
      .stdout.toString()
      .trim();

  test("commits synced manifests + changelog and creates an annotated tag", () => {
    const dir = repo();
    release(dir, "1.0.0", "2026-10-01");
    expect(git(dir, "log", "-1", "--format=%s")).toBe("chore(release): 1.0.0");
    expect(
      git(dir, "show", "--name-only", "--format=", "HEAD").split("\n").sort()
    ).toEqual([
      "CHANGELOG.md",
      "Cargo.lock",
      "Cargo.toml",
      "bun.lock",
      "package.json",
      "packages/a/package.json",
      "packages/dsp/rust/Cargo.lock",
      "packages/dsp/rust/Cargo.toml",
    ]);
    expect(git(dir, "cat-file", "-t", "v1.0.0")).toBe("tag");
    expect(git(dir, "status", "--porcelain")).toBe("");
    expect(
      readFileSync(join(dir, "packages/a/package.json"), "utf8")
    ).toContain('"1.0.0"');
  });

  test("refuses a dirty tree, an existing tag, or a missing or empty Unreleased section", () => {
    const dirty = repo();
    writeFileSync(join(dirty, "stray.txt"), "x");
    expect(() => release(dirty, "1.0.0", "2026-10-01")).toThrow("not clean");

    const tagged = repo();
    git(tagged, "tag", "v1.0.0");
    expect(() => release(tagged, "1.0.0", "2026-10-01")).toThrow(
      "already exists"
    );

    const nothingToSay = repo();
    writeFileSync(
      join(nothingToSay, "CHANGELOG.md"),
      changelog.replace("### Added\n\n- Something.\n\n", "")
    );
    git(nothingToSay, "commit", "-q", "-am", "empty unreleased");
    expect(() => release(nothingToSay, "1.0.0", "2026-10-01")).toThrow(
      "is empty"
    );
    expect(git(nothingToSay, "tag", "--list")).toBe("");
    expect(git(nothingToSay, "status", "--porcelain")).toBe("");

    const noHeading = repo();
    writeFileSync(join(noHeading, "CHANGELOG.md"), "# Changelog\n");
    git(noHeading, "commit", "-q", "-am", "drop unreleased");
    expect(() => release(noHeading, "1.0.0", "2026-10-01")).toThrow(
      "Unreleased"
    );
  });
});
