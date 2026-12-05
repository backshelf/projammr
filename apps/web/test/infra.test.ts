import { describe, expect, it } from "bun:test";
import { join } from "node:path";

import { composeEnv } from "../../e2e/src/stack";

const repoRoot = join(import.meta.dir, "..", "..", "..");
const read = (file: string) => Bun.file(join(repoRoot, file)).text();

type WorkflowJob = {
  if?: string;
  needs?: string | string[];
  steps?: { name?: string; run?: string; uses?: string }[];
};

type WorkflowFile = {
  on?: {
    push?: { paths?: string[] };
    workflow_dispatch?: unknown;
  };
  jobs?: Record<string, WorkflowJob>;
};

describe("Turbo, CI, release E2E, and stack config invariants", () => {
  it("declares session-diff and media inputs in turbo.json (web-e2e-and-infra-04)", async () => {
    const turbo = JSON.parse(await read("turbo.json")) as {
      tasks: Record<string, { inputs?: string[] }>;
    };

    const webBuildInputs = turbo.tasks["web#build"]?.inputs ?? [];
    expect(webBuildInputs).toContain(
      "$TURBO_ROOT$/packages/session-diff/package.json"
    );
    expect(webBuildInputs).toContain(
      "$TURBO_ROOT$/packages/session-diff/src/**"
    );
    expect(webBuildInputs).toContain("$TURBO_ROOT$/packages/ui/src/**");

    const typegenInputs = turbo.tasks.typegen?.inputs ?? [];
    expect(typegenInputs).toContain("../../packages/media/package.json");
    expect(typegenInputs).toContain("../../packages/media/src/**");
    expect(typegenInputs).toContain("../../packages/session-diff/package.json");
    expect(typegenInputs).toContain("../../packages/session-diff/src/**");
  });

  it("triggers GitHub Pages deploys on UI, session-diff, lockfile, and workflow changes (web-e2e-and-infra-04)", async () => {
    const pages = Bun.YAML.parse(
      await read(".github/workflows/pages.yml")
    ) as WorkflowFile;
    const paths = pages.on?.push?.paths ?? [];

    for (const required of [
      "apps/web/**",
      "packages/ui/src/**",
      "packages/session-diff/src/**",
      "package.json",
      "bun.lock",
      ".github/workflows/pages.yml",
    ]) {
      expect(paths, `pages.yml paths missing ${required}`).toContain(required);
    }
  });

  it("runs static gates on pull requests and covers dit-app Rust, Ableton, Python, and live dit-to-server integration in ci.yml (SEAM-11)", async () => {
    const rawCi = await read(".github/workflows/ci.yml");
    const ci = Bun.YAML.parse(rawCi) as WorkflowFile;
    const jobs = ci.jobs ?? {};

    for (const gate of ["lint", "format", "typecheck", "audit"]) {
      expect(jobs[gate], `ci.yml missing job ${gate}`).toBeDefined();
      expect(
        jobs[gate]?.if ?? "",
        `${gate} must not skip pull_request`
      ).not.toContain("pull_request");
    }

    expect(jobs["dit-app-rust"]).toBeDefined();
    const ditAppRuns = (jobs["dit-app-rust"]?.steps ?? [])
      .map((step) => step.run ?? "")
      .join("\n");
    expect(ditAppRuns).toContain(
      "cargo test --manifest-path src-tauri/Cargo.toml"
    );
    expect(ditAppRuns).toContain("bun run lint:rust");

    const testBuildRuns = (jobs["test-build"]?.steps ?? [])
      .map((step) => step.run ?? "")
      .join("\n");
    expect(testBuildRuns).toContain(
      "python3 -m unittest discover -s packages/dit/crates/dit-daw-ableton/script/tests"
    );
    expect(testBuildRuns).toContain("bun test extensions/ableton/src");
    expect(testBuildRuns).toContain("apps/e2e/src/dit-integration.ts");
  });

  it("gates release publishing on Playwright + axe E2E and exposes manual e2e.yml (web-e2e-and-infra-12)", async () => {
    const release = Bun.YAML.parse(
      await read(".github/workflows/release.yml")
    ) as WorkflowFile;
    const e2eJob = release.jobs?.e2e;
    expect(e2eJob).toBeDefined();
    const e2eRuns = (e2eJob?.steps ?? [])
      .map((step) => step.run ?? "")
      .join("\n");
    expect(e2eRuns).toContain("playwright install --with-deps chromium webkit");
    expect(e2eRuns).toContain("bun run --cwd apps/e2e test:e2e");

    const publishNeeds = release.jobs?.publish?.needs;
    expect(
      Array.isArray(publishNeeds) ? publishNeeds : [publishNeeds]
    ).toContain("e2e");

    const manualE2e = Bun.YAML.parse(
      await read(".github/workflows/e2e.yml")
    ) as WorkflowFile;
    expect(manualE2e.on?.workflow_dispatch).toBeDefined();
    const manualE2eRuns = (manualE2e.jobs?.e2e?.steps ?? [])
      .map((step) => step.run ?? "")
      .join("\n");
    expect(manualE2eRuns).toContain(
      'PROJAMMR_VERSION="${PROJAMMR_VERSION:-e2e}" bun apps/e2e/src/stack.ts up'
    );
  });

  it("preserves Windows Docker Desktop env vars and cleans up visitor contexts on failure (web-e2e-and-infra-05)", async () => {
    const filtered = composeEnv({
      PATH: "C:\\Windows\\System32",
      USERPROFILE: "C:\\Users\\studio",
      SystemRoot: "C:\\Windows",
      ComSpec: "C:\\Windows\\System32\\cmd.exe",
      APPDATA: "C:\\Users\\studio\\AppData\\Roaming",
      LOCALAPPDATA: "C:\\Users\\studio\\AppData\\Local",
      ProgramData: "C:\\ProgramData",
      PATHEXT: ".COM;.EXE;.BAT;.CMD",
      PUBLIC_HOST: "should-not-leak.example",
      COMPOSE_FILE: "docker-compose.tailscale.yml",
      BETTER_AUTH_SECRET: "secret",
    });

    expect(filtered.USERPROFILE).toBe("C:\\Users\\studio");
    expect(filtered.SystemRoot).toBe("C:\\Windows");
    expect(filtered.ComSpec).toBe("C:\\Windows\\System32\\cmd.exe");
    expect(filtered.APPDATA).toBe("C:\\Users\\studio\\AppData\\Roaming");
    expect(filtered.LOCALAPPDATA).toBe("C:\\Users\\studio\\AppData\\Local");
    expect(filtered.ProgramData).toBe("C:\\ProgramData");
    expect(filtered.PATHEXT).toBe(".COM;.EXE;.BAT;.CMD");
    expect(filtered.PUBLIC_HOST).toBeUndefined();
    expect(filtered.COMPOSE_FILE).toBeUndefined();
    expect(filtered.BETTER_AUTH_SECRET).toBeUndefined();

    for (const spec of [
      "apps/e2e/tests/invite.spec.ts",
      "apps/e2e/tests/share-guest-comment.spec.ts",
    ]) {
      const source = await read(spec);
      expect(source, spec).toMatch(
        /newVisitorContext\(browser\);\s*try\s*\{[\s\S]*?\}\s*finally\s*\{\s*await visitor\.close\(\);\s*\}/
      );
    }
  });
});
