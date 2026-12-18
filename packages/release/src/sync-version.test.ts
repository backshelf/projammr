import { afterEach, beforeEach, describe, expect, test } from "bun:test";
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
  setBunLockVersions,
  setCargoLockVersions,
  setCargoWorkspaceVersion,
  syncVersion,
} from "./sync-version";

const manifest = (name: string, version: string) =>
  `{\n  "name": "${name}",\n  "version": "${version}",\n  "files": ["a", "b"],\n  "dependencies": {\n    "x": "1.0.0"\n  }\n}\n`;

const cargoToml = (version: string) =>
  `[package]\nname = "projammr_dsp"\nversion = "${version}"\nedition = "2024"\n\n[dependencies]\nrubato = { version = "1.0.0" }\n`;

const cargoLock = (version: string) =>
  `[[package]]\nname = "rubato"\nversion = "1.0.0"\n\n[[package]]\nname = "projammr_dsp"\nversion = "${version}"\ndependencies = [\n "rubato",\n]\n`;

const ditToml = (version: string) =>
  `[workspace]\nresolver = "3"\nmembers = ["crates/*"]\n\n[workspace.package]\nversion = "${version}"\nedition = "2024"\n\n[workspace.dependencies]\nclap = { version = "0.0.0", features = ["derive"] }\nhex = "0.0.0"\n\n[profile.release]\nlto = true\n`;

const rootWorkspaceToml = (version: string) =>
  `[workspace]\nresolver = "3"\nmembers = ["crates/dit-projammr", "apps/desktop/src-tauri"]\n\n[workspace.package]\nversion = "${version}"\nedition = "2024"\n\n[workspace.dependencies]\ndit-core = { path = "dit/crates/dit-core" }\n`;

const rootWorkspaceLock = (version: string) =>
  `[[package]]\nname = "projammr-desktop"\nversion = "${version}"\ndependencies = [\n "dit-core",\n "dit-projammr",\n "tauri",\n]\n\n[[package]]\nname = "dit-projammr"\nversion = "${version}"\n\n[[package]]\nname = "dit-core"\nversion = "${version}"\n\n[[package]]\nname = "tauri"\nversion = "2.12.4"\nsource = "registry+https://github.com/rust-lang/crates.io-index"\nchecksum = "abc"\n`;

const ditLock = (version: string) =>
  `[[package]]\nname = "dit-cli"\nversion = "${version}"\ndependencies = [\n "dit-core",\n]\n\n[[package]]\nname = "dit-core"\nversion = "${version}"\n\n[[package]]\nname = "hex"\nversion = "0.0.0"\nsource = "registry+https://github.com/rust-lang/crates.io-index"\nchecksum = "abc"\n`;

const bunLock = (a: string, b: string) =>
  `{\n  "lockfileVersion": 1,\n  "workspaces": {\n    "": {\n      "name": "root",\n    },\n    "packages/a": {\n      "name": "a",\n      "version": "${a}",\n      "dependencies": {\n        "x": "1.0.0",\n      },\n    },\n    "apps/b": {\n      "name": "b",\n      "version": "${b}",\n    },\n  },\n  "packages": {\n    "a": ["a@workspace:packages/a"],\n    "x": ["x@1.0.0", "", {}, "sha"],\n  },\n}\n`;

let root: string;

function write(file: string, text: string) {
  mkdirSync(join(root, file, ".."), { recursive: true });
  writeFileSync(join(root, file), text);
}

const read = (file: string) => readFileSync(join(root, file), "utf8");
const toCrlf = (text: string) => text.replaceAll("\n", "\r\n");

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "sync-version-"));
  write(
    "package.json",
    `{\n  "name": "root",\n  "version": "0.9.0",\n  "workspaces": [\n    "packages/*",\n    "apps/*"\n  ]\n}\n`
  );
  write("packages/a/package.json", manifest("a", "0.0.1"));
  write("apps/b/package.json", manifest("b", "1.0.0"));
  write("packages/dsp/package.json", manifest("dsp", "0.0.0"));
  write("packages/dsp/rust/Cargo.toml", cargoToml("0.0.0"));
  write("packages/dsp/rust/Cargo.lock", cargoLock("0.0.0"));
  write("dit/Cargo.toml", ditToml("0.0.0"));
  write("dit/Cargo.lock", ditLock("0.0.0"));
  write("Cargo.toml", rootWorkspaceToml("0.0.0"));
  write("Cargo.lock", rootWorkspaceLock("0.0.0"));
  write("bun.lock", bunLock("0.0.1", "1.0.0"));
});

afterEach(() => rmSync(root, { recursive: true, force: true }));

describe("syncVersion", () => {
  test("syncs every workspace manifest, Cargo.toml, Cargo.lock, and bun.lock without altering root or registry deps", () => {
    const rootBefore = read("package.json");
    const changed = syncVersion(root);
    expect(changed).toHaveLength(10);
    expect(read("package.json")).toBe(rootBefore);
    expect(read("dit/Cargo.toml")).toBe(ditToml("0.9.0"));
    expect(read("dit/Cargo.lock")).toBe(ditLock("0.9.0"));
    expect(read("Cargo.toml")).toBe(rootWorkspaceToml("0.9.0"));
    expect(read("Cargo.lock")).toBe(rootWorkspaceLock("0.9.0"));
    expect(read("bun.lock")).toBe(bunLock("0.9.0", "0.9.0"));
    expect(read("apps/b/package.json")).toBe(manifest("b", "0.9.0"));
    expect(read("packages/dsp/rust/Cargo.toml")).toBe(cargoToml("0.9.0"));
    expect(read("packages/dsp/rust/Cargo.lock")).toBe(cargoLock("0.9.0"));
    expect(syncVersion(root)).toEqual([]);
  });

  test("--check reports drifted manifests and bun.lock without writing", () => {
    const before = read("packages/a/package.json");
    expect(syncVersion(root, { check: true })).toContain(
      "packages/a/package.json"
    );
    expect(read("packages/a/package.json")).toBe(before);

    syncVersion(root);
    expect(syncVersion(root, { check: true })).toEqual([]);

    write("bun.lock", bunLock("0.9.0", "0.8.0"));
    expect(syncVersion(root, { check: true })).toEqual(["bun.lock"]);
  });

  test("handles CRLF line endings and Windows backslash workspace paths", () => {
    expect(setCargoWorkspaceVersion(toCrlf(ditToml("0.0.0")), "0.9.0")).toBe(
      toCrlf(ditToml("0.9.0"))
    );
    expect(
      setCargoLockVersions(toCrlf(ditLock("0.0.0")), "0.9.0", (name) =>
        name.startsWith("dit-")
      )
    ).toBe(toCrlf(ditLock("0.9.0")));
    expect(
      setBunLockVersions(toCrlf(bunLock("0.0.1", "1.0.0")), "0.9.0", [
        "packages\\a",
        "apps\\b",
      ])
    ).toBe(toCrlf(bunLock("0.9.0", "0.9.0")));
  });

  test("throws when a Cargo workspace manifest lacks [workspace.package] version", () => {
    const text = `[workspace]\nmembers = ["crates/*"]\n`;
    expect(() => setCargoWorkspaceVersion(text, "0.9.0")).toThrow(
      "[workspace.package]"
    );
  });
});
