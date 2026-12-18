/**
 * Verifies that Projammr consumes `backshelf/dit` cleanly and consistently at a
 * single pinned release tag:
 *
 * 1. No top-level `dit/` directory exists in the repository.
 * 2. Root `Cargo.toml` pins every generic `dit-*` crate in `[workspace.dependencies]`
 *    to `git = "https://github.com/backshelf/dit.git"` and the exact same `tag = "vX.Y.Z"`,
 *    with no local `path = "dit/..."` dependencies anywhere in the workspace.
 * 3. Root `package.json` `workspaces` contains no `dit/` entry, and every workspace
 *    `package.json` declaring `@backshelf/dit-wasm` pins it to the matching GitHub
 *    release tarball URL (`https://github.com/backshelf/dit/releases/download/<tag>/dit-wasm-<version>.tgz`).
 * 4. `.github/workflows/ci.yml` sets `DIT_TAG` to the exact same tag for its
 *    `dit-cli` / `dit-conformance` installs, runs `bun run check:dit-pin`, and has no
 *    stale references to local `dit/Cargo.toml` or `dit/target`.
 */

import { existsSync, readFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";

const REPO_ROOT = resolve(import.meta.dir, "..");
const EXPECTED_GIT_URL = "https://github.com/backshelf/dit.git";
const EXPECTED_DIT_CRATES = [
  "dit-cli",
  "dit-core",
  "dit-daemon",
  "dit-daw-ableton",
  "dit-daws",
  "dit-ipc",
] as const;

const violations: string[] = [];

function rel(file: string): string {
  return relative(REPO_ROOT, file).replaceAll("\\", "/");
}

// 1. Ensure top-level `dit/` directory is gone.
if (existsSync(join(REPO_ROOT, "dit"))) {
  violations.push(
    "top-level `dit/` directory still exists; Projammr must consume backshelf/dit by release tag"
  );
}

// 2. Parse root Cargo.toml `[workspace.dependencies]` for dit-* pins.
let pinnedTag: string | null = null;
{
  const cargoTomlPath = join(REPO_ROOT, "Cargo.toml");
  const cargoToml = readFileSync(cargoTomlPath, "utf8");

  if (/path\s*=\s*"dit\//.test(cargoToml)) {
    violations.push(
      'Cargo.toml still contains a local `path = "dit/..."` dependency'
    );
  }
  if (/^\s*"dit"\s*,?\s*$/m.test(cargoToml)) {
    violations.push('Cargo.toml still lists `"dit"` in workspace config');
  }

  const foundTags = new Map<string, string>();
  for (const crateName of EXPECTED_DIT_CRATES) {
    const lineRe = new RegExp(`^\\s*${crateName}\\s*=\\s*\\{([^}]*)\\}`, "m");
    const match = lineRe.exec(cargoToml);
    if (!match?.[1]) {
      violations.push(
        `Cargo.toml [workspace.dependencies] is missing git+tag entry for ${crateName}`
      );
      continue;
    }
    const spec = match[1];
    const gitMatch = /\bgit\s*=\s*"([^"]+)"/.exec(spec);
    const tagMatch = /\btag\s*=\s*"([^"]+)"/.exec(spec);
    if (gitMatch?.[1] !== EXPECTED_GIT_URL) {
      violations.push(
        `Cargo.toml ${crateName} must use git = "${EXPECTED_GIT_URL}", got ${JSON.stringify(gitMatch?.[1] ?? null)}`
      );
    }
    if (
      !tagMatch?.[1] ||
      !/^v\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(tagMatch[1])
    ) {
      violations.push(
        `Cargo.toml ${crateName} must specify a semver tag like "v0.1.0", got ${JSON.stringify(tagMatch?.[1] ?? null)}`
      );
      continue;
    }
    foundTags.set(crateName, tagMatch[1]);
  }

  const distinctTags = new Set(foundTags.values());
  if (distinctTags.size > 1) {
    violations.push(
      `Cargo.toml generic dit crates disagree on tag: ${[...foundTags.entries()]
        .map(([k, v]) => `${k}=${v}`)
        .join(", ")}`
    );
  }
  pinnedTag = [...distinctTags][0] ?? null;

  // Guard member manifests against sneaking local `dit/` path deps back in.
  for (const memberManifest of [
    "crates/dit-projammr/Cargo.toml",
    "apps/desktop/src-tauri/Cargo.toml",
  ]) {
    const full = join(REPO_ROOT, memberManifest);
    if (
      existsSync(full) &&
      /path\s*=\s*"[^"]*dit\/crates\//.test(readFileSync(full, "utf8"))
    ) {
      violations.push(
        `${memberManifest} contains a local path dependency into dit/crates/`
      );
    }
  }
}

// 3. Check root package.json workspaces and all workspace `@backshelf/dit-wasm` specs.
const wasmConsumers: string[] = [];
{
  const rootPkgPath = join(REPO_ROOT, "package.json");
  const rootPkg = JSON.parse(readFileSync(rootPkgPath, "utf8")) as {
    workspaces?: string[];
  };
  const workspaces = rootPkg.workspaces ?? [];
  for (const ws of workspaces) {
    if (ws === "dit" || ws.startsWith("dit/")) {
      violations.push(`package.json workspaces still includes "${ws}"`);
    }
  }

  const expectedTarball =
    pinnedTag !== null
      ? `https://github.com/backshelf/dit/releases/download/${pinnedTag}/dit-wasm-${pinnedTag.slice(1)}.tgz`
      : null;

  const manifestPaths = [
    rootPkgPath,
    ...workspaces.flatMap((pattern) =>
      [
        ...new Bun.Glob(`${pattern}/package.json`).scanSync({ cwd: REPO_ROOT }),
      ].map((file) => join(REPO_ROOT, file))
    ),
  ].sort();

  for (const pkgPath of manifestPaths) {
    const pkg = JSON.parse(readFileSync(pkgPath, "utf8")) as {
      dependencies?: Record<string, string>;
      devDependencies?: Record<string, string>;
      peerDependencies?: Record<string, string>;
      optionalDependencies?: Record<string, string>;
    };
    for (const section of [
      "dependencies",
      "devDependencies",
      "peerDependencies",
      "optionalDependencies",
    ] as const) {
      const spec = pkg[section]?.["@backshelf/dit-wasm"];
      if (spec === undefined) continue;
      wasmConsumers.push(rel(pkgPath));
      if (expectedTarball && spec !== expectedTarball) {
        violations.push(
          `${rel(pkgPath)} ${section}["@backshelf/dit-wasm"] is ${JSON.stringify(spec)}, expected ${JSON.stringify(expectedTarball)}`
        );
      }
    }
  }

  if (wasmConsumers.length === 0) {
    violations.push("no workspace package.json declares @backshelf/dit-wasm");
  }
}

// 4. Check CI workflow pin consistency and absence of stale local dit/ commands.
{
  const ciPath = join(REPO_ROOT, ".github/workflows/ci.yml");
  const ciText = readFileSync(ciPath, "utf8");

  if (/dit\/Cargo\.toml|dit\/target|check:dit-boundary/.test(ciText)) {
    violations.push(
      `${rel(ciPath)} still references local dit/Cargo.toml, dit/target, or check:dit-boundary`
    );
  }
  if (!ciText.includes("bun run check:dit-pin")) {
    violations.push(`${rel(ciPath)} does not run \`bun run check:dit-pin\``);
  }

  const ciTagMatches = [
    ...ciText.matchAll(/^\s*DIT_TAG:\s*["']?([^\s"'#]+)["']?/gm),
  ];
  if (ciTagMatches.length === 0) {
    violations.push(
      `${rel(ciPath)} must declare DIT_TAG pinned to ${pinnedTag ?? "<tag>"}`
    );
  }
  for (const match of ciTagMatches) {
    const ciTag = match[1]!;
    if (pinnedTag && ciTag !== pinnedTag) {
      violations.push(
        `${rel(ciPath)} declares DIT_TAG=${JSON.stringify(ciTag)}, expected ${JSON.stringify(pinnedTag)}`
      );
    }
  }

  if (!ciText.includes(EXPECTED_GIT_URL)) {
    violations.push(
      `${rel(ciPath)} must install dit-cli / dit-conformance from ${EXPECTED_GIT_URL}`
    );
  }
}

// 5. Check desktop build.rs and e2e runners have no stale local dit/ references.
for (const file of [
  "apps/desktop/src-tauri/build.rs",
  "apps/e2e/src/dit-conformance.ts",
  "apps/e2e/src/dit-integration.ts",
]) {
  const full = join(REPO_ROOT, file);
  const text = readFileSync(full, "utf8");
  if (/dit\/Cargo\.toml|dit\/target\//.test(text)) {
    violations.push(
      `${file} still references local dit/Cargo.toml or dit/target/`
    );
  }
}

if (violations.length > 0) {
  console.error("dit pin consistency check failed:");
  for (const v of violations) {
    console.error(`  - ${v}`);
  }
  process.exit(1);
}

console.log(
  `dit pin consistency check passed (tag ${pinnedTag}, ${EXPECTED_DIT_CRATES.length} Cargo deps, ${wasmConsumers.length} WASM tarball consumers, CI synced).`
);
