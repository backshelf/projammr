import { describe, expect, it } from "bun:test";
import { readdir } from "node:fs/promises";
import { dirname, join, relative, resolve } from "node:path";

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

  it("runs static gates on pull requests and covers desktop Rust, Ableton extension, dit pin consistency, and live dit-to-server integration & conformance in ci.yml (SEAM-11)", async () => {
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

    const lintRuns = (jobs.lint?.steps ?? [])
      .map((step) => step.run ?? "")
      .join("\n");
    expect(lintRuns).toContain("bun run check:dit-pin");

    expect(jobs["desktop-rust"]).toBeDefined();
    const desktopRuns = (jobs["desktop-rust"]?.steps ?? [])
      .map((step) => step.run ?? "")
      .join("\n");
    expect(desktopRuns).toContain(
      "cargo test --manifest-path Cargo.toml --workspace"
    );
    expect(desktopRuns).toContain(
      "cargo clippy --manifest-path Cargo.toml --workspace --all-targets -- -D warnings"
    );

    const runsOf = (job: string) =>
      (jobs[job]?.steps ?? []).map((step) => step.run ?? "").join("\n");
    expect(runsOf("build")).toContain("bun run build");
    expect(runsOf("test")).toContain("bun run test:ci");
    expect(runsOf("test")).toContain("bun test extensions/ableton/src");
    expect(runsOf("server")).toContain("bun run test");
    expect(runsOf("dit")).toContain("apps/e2e/src/dit-integration.ts");
    expect(runsOf("dit")).toContain("apps/e2e/src/dit-conformance.ts");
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

  it("gates edge Docker publishes on successful CI workflow_run (web-e2e-and-infra-06)", async () => {
    const raw = await read(".github/workflows/images-edge.yml");
    const workflow = Bun.YAML.parse(raw) as {
      on?: {
        push?: unknown;
        workflow_run?: {
          workflows?: string[];
          types?: string[];
          branches?: string[];
        };
      };
      jobs?: Record<string, WorkflowJob>;
    };
    expect(workflow.on?.push).toBeUndefined();
    expect(workflow.on?.workflow_run?.workflows).toContain("CI");
    expect(workflow.on?.workflow_run?.types).toContain("completed");
    expect(workflow.on?.workflow_run?.branches).toContain("master");
    expect(workflow.jobs?.images?.if ?? "").toContain(
      "github.event.workflow_run.conclusion == 'success'"
    );
  });

  it("aligns backup volume ownership and Dependabot coverage (web-e2e-and-infra-07)", async () => {
    const compose = await read("docker-compose.yml");
    expect(compose).toContain("chown 1000:1000 /backups");
    expect(compose).toContain(
      'chown 1000:1000 "/backups/manual-$$ts.dump" "/backups/static-$$ts.tar.gz"'
    );

    const dependabot = Bun.YAML.parse(await read(".github/dependabot.yml")) as {
      updates: { "package-ecosystem": string; directory: string }[];
    };
    expect(
      dependabot.updates.some(
        (entry) =>
          entry["package-ecosystem"] === "cargo" &&
          entry.directory === "/packages/dsp/rust"
      )
    ).toBe(true);
    expect(
      dependabot.updates.some(
        (entry) =>
          entry["package-ecosystem"] === "docker" && entry.directory === "/"
      )
    ).toBe(true);
    expect(
      dependabot.updates.some(
        (entry) =>
          entry["package-ecosystem"] === "docker-compose" &&
          entry.directory === "/"
      )
    ).toBe(true);
  });

  it("covers every transitively imported @workspace/ui component in site.css @source and copies server runtime workspaces generically in Dockerfile (web-e2e-and-infra-08 / SEAM-09)", async () => {
    const siteCss = await read("apps/web/src/styles/site.css");
    const uiSrcRoot = join(repoRoot, "packages/ui/src");
    const webSrcRoot = join(repoRoot, "apps/web/src");

    const declaredSources = new Set(
      [...siteCss.matchAll(/@source\s+"([^"]+)";/g)].map((match) =>
        resolve(join(repoRoot, "apps/web/src/styles"), match[1]!).replaceAll(
          "\\",
          "/"
        )
      )
    );

    const webFiles = (
      await readdir(webSrcRoot, { recursive: true, withFileTypes: true })
    )
      .filter(
        (entry) => entry.isFile() && /\.(astro|ts|tsx|mdx)$/.test(entry.name)
      )
      .map((entry) => join(entry.parentPath, entry.name));

    const resolveUiFile = async (basePath: string): Promise<string | null> => {
      for (const candidate of [
        basePath,
        `${basePath}.tsx`,
        `${basePath}.ts`,
        join(basePath, "index.tsx"),
        join(basePath, "index.ts"),
      ]) {
        if (await Bun.file(candidate).exists()) {
          return candidate.replaceAll("\\", "/");
        }
      }
      return null;
    };

    // Collect runtime value imports (skip type-only imports, CSS, and font assets).
    const visited = new Set<string>();
    const queue: string[] = [];
    for (const file of webFiles) {
      const text = await Bun.file(file).text();
      for (const match of text.matchAll(
        /^\s*import\s+(?!type\b)[^;\n]*?from\s+["']@workspace\/ui\/([^"']+)["']/gm
      )) {
        const sub = match[1]!;
        if (/\.(css|woff2)(\?.*)?$/.test(sub)) continue;
        const resolved = await resolveUiFile(join(uiSrcRoot, sub));
        if (resolved && !visited.has(resolved)) {
          visited.add(resolved);
          queue.push(resolved);
        }
      }
    }

    while (queue.length > 0) {
      const current = queue.shift()!;
      const text = await Bun.file(current).text();
      for (const match of text.matchAll(
        /^\s*(?:import|export)\s+(?!type\b)[^;\n]*?from\s+["'](\.[^"']+)["']/gm
      )) {
        const spec = match[1]!.replace(/\.js$/, "");
        const resolved = await resolveUiFile(resolve(dirname(current), spec));
        if (
          resolved &&
          resolved.startsWith(uiSrcRoot.replaceAll("\\", "/")) &&
          !visited.has(resolved)
        ) {
          visited.add(resolved);
          queue.push(resolved);
        }
      }
    }

    // Every UI file that emits Tailwind class names (`className=` or `LABEL` etc.)
    // must be covered by `@source` in `site.css`.
    const missingSources: string[] = [];
    for (const uiFile of visited) {
      const text = await Bun.file(uiFile).text();
      const emitsClasses =
        uiFile.endsWith(".tsx") || /\b(?:LABEL|className)\b/.test(text);
      if (emitsClasses && !declaredSources.has(uiFile)) {
        missingSources.push(relative(repoRoot, uiFile).replaceAll("\\", "/"));
      }
    }
    expect(missingSources).toEqual([]);

    // Dockerfile must copy every runtime workspace server dependency in
    // `prod-deps` and `api`, and copy workspace `node_modules` generically.
    const serverPkg = JSON.parse(await read("apps/server/package.json")) as {
      dependencies: Record<string, string>;
    };
    const rootPkg = JSON.parse(await read("package.json")) as {
      workspaces: string[];
    };
    const workspaceDirsByName = new Map<string, string>();
    for (const pattern of rootPkg.workspaces) {
      for (const manifest of new Bun.Glob(`${pattern}/package.json`).scanSync({
        cwd: repoRoot,
      })) {
        const normalized = manifest.replaceAll("\\", "/");
        const pkg = JSON.parse(await read(normalized)) as { name: string };
        workspaceDirsByName.set(pkg.name, dirname(normalized));
      }
    }
    const runtimeWorkspaces = Object.entries(serverPkg.dependencies)
      .filter(([, version]) => version.startsWith("workspace:"))
      .map(([name]) => {
        const dir = workspaceDirsByName.get(name);
        if (!dir) throw new Error(`unknown workspace dependency ${name}`);
        return dir;
      })
      .sort();

    const dockerfile = await read("Dockerfile");
    const prodDepsStage =
      dockerfile.match(/FROM base AS prod-deps[\s\S]*?(?=^# ----)/m)?.[0] ?? "";
    const apiStage =
      dockerfile.match(/FROM base AS api[\s\S]*?(?=^# ----)/m)?.[0] ?? "";

    for (const dir of runtimeWorkspaces) {
      expect(prodDepsStage, `prod-deps missing ${dir}`).toContain(
        `${dir}/package.json`
      );
      expect(apiStage, `api stage missing ${dir}`).toContain(dir);
    }
    expect(prodDepsStage).toContain("/workspace-deps/packages");
    expect(apiStage).toContain(
      "COPY --from=prod-deps --chown=bun:bun /workspace-deps/packages /app/packages"
    );
  });

  it("keeps docs/agents/dit.md in sync with dit remote ref paths, notify version, and ABI_VERSION", async () => {
    const doc = await read("docs/agents/dit.md");
    const wasmHost = await read(
      "apps/server/node_modules/@backshelf/dit-wasm/src/wasm.ts"
    );
    const abiMatch = /export const ABI_VERSION = (\d+);/.exec(wasmHost);
    expect(abiMatch).not.toBeNull();
    expect(doc).not.toContain("refs/remotes/hub/");
    expect(doc).toContain("refs/remotes/<set id>/<branch>");
    expect(doc).toContain("refs/remote/<set id>.json");
    expect(doc).not.toContain("notify 8.");
    expect(doc).toContain("notify 9.0.0");
    expect(doc).toContain(`ABI_VERSION\` (${abiMatch![1]})`);
  });

  it("removes dead Cloudflare Pages config and ships static GitHub Pages redirects (web-e2e-and-infra-09)", async () => {
    for (const dead of [
      "apps/web/wrangler.toml",
      "apps/web/public/_headers",
      "apps/web/public/_redirects",
    ]) {
      expect(await Bun.file(join(repoRoot, dead)).exists(), dead).toBe(false);
    }

    const scannerRedirect = await read("apps/web/public/scanner/index.html");
    expect(scannerRedirect).toContain('url=/projammr/dit/"');
    const docsScannerRedirect = await read(
      "apps/web/public/docs/scanner/index.html"
    );
    expect(docsScannerRedirect).toContain('url=/projammr/docs/"');

    const dockerignore = await read(".dockerignore");
    expect(dockerignore).not.toContain("Cloudflare Pages");
  });
});
