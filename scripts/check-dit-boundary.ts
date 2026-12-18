/**
 * Verifies that top-level `dit/` is completely self-contained and ready for
 * standalone extraction (`git subtree split --prefix=dit`):
 *
 * 1. Every crate in `dit/Cargo.toml` is one of the 8 generic crates, lives
 *    under `dit/`, and declares `Apache-2.0` licensing.
 * 2. `dit/Cargo.lock` contains no Projammr crates (`dit-projammr`, `projammr-desktop`).
 * 3. `dit/packages/wasm/package.json` is `@backshelf/dit-wasm` (`Apache-2.0`)
 *    with zero `@workspace/*` dependencies, and its `tsconfig.json` has no
 *    `extends` pointing outside `dit/`.
 * 4. No file in `dit/Cargo.toml`, `dit/crates/* /Cargo.toml`, `dit/crates/* /src/**`,
 *    or `dit/packages/wasm/**` references `@workspace/`, `apps/`,
 *    `crates/dit-projammr`, `dit-projammr`, `dit_projammr`, `AGPL`, `projammr`,
 *    or any relative `..` path that escapes `dit/`.
 */

import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";

const REPO_ROOT = resolve(import.meta.dir, "..");
const DIT_ROOT = join(REPO_ROOT, "dit");

const EXPECTED_CRATES = [
  "dit-cli",
  "dit-conformance",
  "dit-core",
  "dit-daemon",
  "dit-daw-ableton",
  "dit-daws",
  "dit-ipc",
  "dit-wasm",
] as const;

const FORBIDDEN_PATTERNS: readonly { label: string; regex: RegExp }[] = [
  { label: "@workspace/", regex: /@workspace\//i },
  { label: "apps/", regex: /\bapps\//i },
  { label: "crates/dit-projammr", regex: /crates\/dit-projammr/i },
  { label: "dit-projammr", regex: /dit[-_]projammr/i },
  { label: "AGPL", regex: /\bagpl\b/i },
  { label: "projammr", regex: /projammr/i },
];

const SKIP_DIRS = new Set(["node_modules", "pkg", "target", ".turbo"]);

const violations: string[] = [];

function rel(file: string): string {
  return relative(REPO_ROOT, file).replaceAll("\\", "/");
}

function isInsideDit(targetPath: string): boolean {
  const r = relative(DIT_ROOT, targetPath);
  return r === "" || (!r.startsWith("..") && !r.includes(":"));
}

function collectFiles(dir: string, out: string[]): void {
  for (const entry of readdirSync(dir)) {
    if (SKIP_DIRS.has(entry)) continue;
    const full = join(dir, entry);
    const st = statSync(full);
    if (st.isDirectory()) {
      collectFiles(full, out);
    } else if (st.isFile()) {
      out.push(full);
    }
  }
}

// 1. Check `cargo metadata --manifest-path dit/Cargo.toml --no-deps`.
{
  const proc = Bun.spawnSync(
    [
      "cargo",
      "metadata",
      "--manifest-path",
      join(DIT_ROOT, "Cargo.toml"),
      "--no-deps",
      "--format-version",
      "1",
    ],
    { cwd: REPO_ROOT }
  );
  if (proc.exitCode !== 0) {
    violations.push(
      `cargo metadata failed for dit/Cargo.toml: ${proc.stderr.toString().trim()}`
    );
  } else {
    const metadata = JSON.parse(proc.stdout.toString()) as {
      packages: {
        name: string;
        license: string | null;
        manifest_path: string;
        dependencies: { name: string }[];
      }[];
    };
    const names = metadata.packages.map((p) => p.name).sort();
    if (JSON.stringify(names) !== JSON.stringify([...EXPECTED_CRATES])) {
      violations.push(
        `dit/Cargo.toml workspace members mismatch: got [${names.join(", ")}], expected [${EXPECTED_CRATES.join(", ")}]`
      );
    }
    for (const pkg of metadata.packages) {
      if (pkg.license !== "Apache-2.0") {
        violations.push(
          `dit crate ${pkg.name} has license ${JSON.stringify(pkg.license)} (expected "Apache-2.0")`
        );
      }
      if (!isInsideDit(resolve(pkg.manifest_path))) {
        violations.push(
          `dit crate ${pkg.name} manifest escapes dit/: ${pkg.manifest_path}`
        );
      }
      for (const dep of pkg.dependencies) {
        if (/projammr/i.test(dep.name)) {
          violations.push(
            `dit crate ${pkg.name} depends on Projammr crate ${dep.name}`
          );
        }
      }
    }
  }
}

// 2. Check `dit/Cargo.lock` for leaked Projammr crates.
{
  const lockPath = join(DIT_ROOT, "Cargo.lock");
  const lockText = readFileSync(lockPath, "utf8");
  if (/name\s*=\s*"(?:dit-projammr|projammr-desktop)"/i.test(lockText)) {
    violations.push(
      `${rel(lockPath)} contains a Projammr crate entry (dit-projammr / projammr-desktop)`
    );
  }
}

// 3. Check `dit/packages/wasm/package.json` and `tsconfig.json`.
{
  const wasmDir = join(DIT_ROOT, "packages/wasm");
  const pkgPath = join(wasmDir, "package.json");
  const pkg = JSON.parse(readFileSync(pkgPath, "utf8")) as {
    name?: string;
    license?: string;
    dependencies?: Record<string, string>;
    devDependencies?: Record<string, string>;
    peerDependencies?: Record<string, string>;
    optionalDependencies?: Record<string, string>;
  };
  if (pkg.name !== "@backshelf/dit-wasm") {
    violations.push(
      `${rel(pkgPath)} name must be "@backshelf/dit-wasm", got ${JSON.stringify(pkg.name)}`
    );
  }
  if (pkg.license !== "Apache-2.0") {
    violations.push(
      `${rel(pkgPath)} license must be "Apache-2.0", got ${JSON.stringify(pkg.license)}`
    );
  }
  for (const section of [
    "dependencies",
    "devDependencies",
    "peerDependencies",
    "optionalDependencies",
  ] as const) {
    for (const [dep, spec] of Object.entries(pkg[section] ?? {})) {
      if (dep.startsWith("@workspace/") || spec.startsWith("workspace:")) {
        violations.push(
          `${rel(pkgPath)} ${section}.${dep} references monorepo workspace (${spec})`
        );
      }
    }
  }

  const tsconfigPath = join(wasmDir, "tsconfig.json");
  const tsconfig = JSON.parse(readFileSync(tsconfigPath, "utf8")) as {
    extends?: string;
  };
  if (tsconfig.extends) {
    if (tsconfig.extends.startsWith("@workspace/")) {
      violations.push(
        `${rel(tsconfigPath)} extends monorepo package ${tsconfig.extends}`
      );
    } else if (tsconfig.extends.startsWith(".")) {
      const target = resolve(wasmDir, tsconfig.extends);
      if (!isInsideDit(target)) {
        violations.push(
          `${rel(tsconfigPath)} extends path escaping dit/: ${tsconfig.extends}`
        );
      }
    }
  }
}

// 4. Scan `dit/Cargo.toml`, `dit/crates/*/Cargo.toml`, `dit/crates/*/src/**`, `dit/packages/wasm/**`.
const filesToScan: string[] = [join(DIT_ROOT, "Cargo.toml")];
for (const entry of readdirSync(join(DIT_ROOT, "crates"))) {
  const crateDir = join(DIT_ROOT, "crates", entry);
  if (!statSync(crateDir).isDirectory()) continue;
  filesToScan.push(join(crateDir, "Cargo.toml"));
  const srcDir = join(crateDir, "src");
  if (statSync(srcDir, { throwIfNoEntry: false })?.isDirectory()) {
    collectFiles(srcDir, filesToScan);
  }
}
collectFiles(join(DIT_ROOT, "packages/wasm"), filesToScan);

// Matches relative path literals starting with `../` (including chained `../../...`).
const RELATIVE_UP_RE = /(?:\.\.\/)+(?:[A-Za-z0-9_.-]+(?:\/[A-Za-z0-9_.-]+)*)?/g;

for (const file of filesToScan.sort()) {
  const text = readFileSync(file, "utf8");
  const lines = text.split(/\r?\n/);
  const fileDir = dirname(file);

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    for (const { label, regex } of FORBIDDEN_PATTERNS) {
      if (regex.test(line)) {
        violations.push(
          `${rel(file)}:${i + 1}: forbidden reference to ${label}: ${line.trim()}`
        );
      }
    }

    for (const match of line.matchAll(RELATIVE_UP_RE)) {
      const candidate = match[0];
      const resolved = resolve(fileDir, candidate);
      if (!isInsideDit(resolved)) {
        violations.push(
          `${rel(file)}:${i + 1}: relative path "${candidate}" escapes dit/ (resolves to ${rel(resolved)})`
        );
      }
    }
  }
}

if (violations.length > 0) {
  console.error("dit/ boundary check failed:");
  for (const v of violations) {
    console.error(`  - ${v}`);
  }
  process.exit(1);
}

console.log(
  `dit/ boundary check passed (${EXPECTED_CRATES.length} Apache-2.0 crates, ${filesToScan.length} files scanned).`
);
