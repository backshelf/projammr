/**
 * Resolves pinned `backshelf/dit` CLI binaries (`dit`, `dit-conformance`) for
 * live E2E checks: honors explicit env overrides (`DIT_CLI_BIN` / `DIT_BIN`,
 * `DIT_CONFORMANCE_BIN`), and otherwise installs the exact tag pinned in root
 * `Cargo.toml` into `<CARGO_TARGET_DIR|target>/dit-bins/<tag>` (reusing the
 * cached binary when already present).
 */
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";

const repoRoot = resolve(import.meta.dir, "../../..");
const exeSuffix = process.platform === "win32" ? ".exe" : "";

export interface DitPin {
  git: string;
  tag: string;
}

/** Reads the `dit-cli` `{ git, tag }` pin from root `Cargo.toml`. */
export function readDitPin(): DitPin {
  const cargoToml = readFileSync(join(repoRoot, "Cargo.toml"), "utf8");
  const match = /^\s*dit-cli\s*=\s*\{([^}]*)\}/m.exec(cargoToml);
  if (!match?.[1]) {
    throw new Error(
      "Could not find `dit-cli` workspace dependency in Cargo.toml"
    );
  }
  const git = /\bgit\s*=\s*"([^"]+)"/.exec(match[1])?.[1];
  const tag = /\btag\s*=\s*"([^"]+)"/.exec(match[1])?.[1];
  if (!git || !tag) {
    throw new Error(
      `Expected git + tag on dit-cli in Cargo.toml, found: ${match[0]}`
    );
  }
  return { git, tag };
}

/** Returns `CARGO_TARGET_DIR` when set, otherwise `<repoRoot>/target`. */
export function cargoTargetDir(): string {
  const fromEnv = process.env.CARGO_TARGET_DIR?.trim();
  return fromEnv ? resolve(fromEnv) : join(repoRoot, "target");
}

/**
 * Resolves a binary from `backshelf/dit` at the tag pinned in root `Cargo.toml`,
 * honoring `envVars` overrides first and caching installed binaries by tag.
 */
export async function resolveDitBinary(options: {
  envVars: readonly string[];
  packageName: string;
  binName: string;
}): Promise<string> {
  for (const envVar of options.envVars) {
    const value = process.env[envVar]?.trim();
    if (value) {
      const resolved = resolve(value);
      if (!(await Bun.file(resolved).exists())) {
        throw new Error(`${envVar} points to a missing binary: ${resolved}`);
      }
      return resolved;
    }
  }

  const { git, tag } = readDitPin();
  const targetDir = cargoTargetDir();
  const installRoot = join(targetDir, "dit-bins", tag);
  const cachedBin = join(installRoot, "bin", `${options.binName}${exeSuffix}`);
  if (await Bun.file(cachedBin).exists()) {
    return cachedBin;
  }

  console.log(
    `Installing ${options.packageName} (${tag}) from ${git} into ${installRoot}...`
  );
  const child = Bun.spawn(
    [
      "cargo",
      "install",
      "--git",
      git,
      "--tag",
      tag,
      "--locked",
      "--bin",
      options.binName,
      "--root",
      installRoot,
      options.packageName,
    ],
    {
      cwd: repoRoot,
      env: {
        ...process.env,
        CARGO_TARGET_DIR: join(targetDir, "dit-bins-build"),
      },
      stdout: "inherit",
      stderr: "inherit",
    }
  );
  const exitCode = await child.exited;
  if (exitCode !== 0) {
    throw new Error(
      `cargo install ${options.packageName}@${tag} failed with exit code ${exitCode}`
    );
  }
  if (!(await Bun.file(cachedBin).exists())) {
    throw new Error(
      `Expected ${options.binName} binary at ${cachedBin} after cargo install`
    );
  }
  return cachedBin;
}
