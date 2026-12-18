/**
 * Live `dit` CLI <-> `apps/server` integration check.
 *
 * Exercises the real `dit` binary against a live `apps/server` process backed
 * by PostgreSQL: OAuth 2.0 device login, `dit whoami`, `dit init`, `dit commit`
 * (including push to `/api/dit/v1/repos/:id/commits`), server persistence checks,
 * `/api/dit/v1/limits` and `/api/uploads/limits` contract verification,
 * `dit clone` round-trip, and `dit logout`.
 *
 * Usage:
 *   DIT_BIN=dit/target/debug/dit DIT_PROJAMMR_BIN=target/debug/dit-projammr bun apps/e2e/src/dit-integration.ts
 *
 * Environment:
 *   DIT_API_URL      Use an already running server instead of spawning apps/server.
 *   DIT_BIN          Path to the compiled `dit` CLI binary.
 *   DIT_PROJAMMR_BIN Path to the compiled `dit-projammr` external subcommand binary.
 *   DIT_API_PORT     Port to bind when spawning apps/server (default: 18088).
 */
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, dirname, join, resolve } from "node:path";
import { gzipSync } from "node:zlib";

const repoRoot = resolve(import.meta.dir, "../../..");
const defaultBin = join(
  repoRoot,
  "dit/target/debug",
  process.platform === "win32" ? "dit.exe" : "dit"
);
const defaultProjammrBin = join(
  repoRoot,
  "target/debug",
  process.platform === "win32" ? "dit-projammr.exe" : "dit-projammr"
);
const ditBin = resolve(process.env.DIT_BIN ?? defaultBin);
const ditProjammrBin = resolve(
  process.env.DIT_PROJAMMR_BIN ?? defaultProjammrBin
);
const ditPath = [dirname(ditProjammrBin), process.env.PATH ?? ""]
  .filter(Boolean)
  .join(delimiter);
const spawnedPort = Number(process.env.DIT_API_PORT ?? 18088);
const externalApiUrl = process.env.DIT_API_URL?.replace(/\/$/, "");
const apiUrl = externalApiUrl ?? `http://127.0.0.1:${spawnedPort}`;

const HEALTH_ATTEMPTS = 60;
const DEVICE_CODE_RE = /Confirm the code\s+([A-Z0-9-]+)/;

/** Minimal valid Ableton Live `.als` XML accepted by `dit-daw-ableton`. */
function minimalAls(tempo = 124): Uint8Array {
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<Ableton MajorVersion="5" MinorVersion="13.0_13013" SchemaChangeCount="2" Creator="Ableton Live 13.0b26">
<LiveSet>
<NextPointeeId Value="10" />
<Tracks />
<MainTrack>
<Name><EffectiveName Value="Main" /><UserName Value="" /></Name>
<AutomationEnvelopes><Envelopes /></AutomationEnvelopes>
<DeviceChain><Mixer>
<Pointee Id="1" />
<Tempo><Manual Value="${tempo}" /></Tempo>
<Volume><Manual Value="1" /></Volume>
</Mixer><DeviceChain><Devices /></DeviceChain></DeviceChain>
</MainTrack>
<SendsPre />
<Scenes>
<Scene Id="0"><Name Value="Scene 0" /><Tempo Value="${tempo}" /></Scene>
</Scenes>
</LiveSet>
</Ableton>
`;
  return gzipSync(Buffer.from(xml, "utf8"));
}

class Session {
  private cookies = new Map<string, string>();

  async request(path: string, init: RequestInit = {}): Promise<Response> {
    const headers = new Headers(init.headers);
    headers.set("Origin", apiUrl);
    if (this.cookies.size > 0) {
      headers.set(
        "Cookie",
        [...this.cookies].map(([name, value]) => `${name}=${value}`).join("; ")
      );
    }
    const response = await fetch(`${apiUrl}${path}`, { ...init, headers });
    for (const cookie of response.headers.getSetCookie()) {
      const [pair = ""] = cookie.split(";");
      const at = pair.indexOf("=");
      if (at > 0) this.cookies.set(pair.slice(0, at), pair.slice(at + 1));
    }
    return response;
  }

  json(path: string, method: string, body: unknown): Promise<Response> {
    return this.request(path, {
      method,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  }
}

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

async function expectStatus(
  response: Response,
  status: number
): Promise<Response> {
  if (response.status !== status) {
    const body = await response.text();
    throw new Error(
      `${response.url} answered ${response.status}, expected ${status}: ${body.slice(0, 400)}`
    );
  }
  return response;
}

async function waitForHealth(): Promise<void> {
  let lastError = "no response";
  for (let attempt = 0; attempt < HEALTH_ATTEMPTS; attempt++) {
    try {
      const response = await fetch(`${apiUrl}/api/health`);
      if (response.ok) return;
      lastError = `HTTP ${response.status}`;
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error);
    }
    await Bun.sleep(500);
  }
  throw new Error(`server did not become healthy at ${apiUrl}: ${lastError}`);
}

async function runDit(
  args: string[],
  options: { cwd: string; configDir: string }
): Promise<{ stdout: string; stderr: string }> {
  const child = Bun.spawn([ditBin, ...args], {
    cwd: options.cwd,
    env: {
      ...process.env,
      PATH: ditPath,
      DIT_CONFIG_DIR: options.configDir,
      DIT_MACHINE: "ci-integration-machine",
    },
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, code] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ]);
  if (code !== 0) {
    throw new Error(
      `dit ${args.join(" ")} exited with ${code}\nstdout: ${stdout}\nstderr: ${stderr}`
    );
  }
  return { stdout, stderr };
}

/** Runs `dit login <apiUrl>` and approves the OAuth device code via the owner session. */
async function loginDit(
  owner: Session,
  options: { cwd: string; configDir: string }
): Promise<void> {
  const child = Bun.spawn([ditBin, "login", apiUrl], {
    cwd: options.cwd,
    env: {
      ...process.env,
      DIT_CONFIG_DIR: options.configDir,
      DIT_MACHINE: "ci-integration-machine",
      // Prevent any desktop browser opener from blocking headless runners.
      BROWSER: "true",
    },
    stdout: "pipe",
    stderr: "pipe",
  });

  const stderrChunks: string[] = [];
  let approved = false;
  const reader = child.stderr.getReader();
  const decoder = new TextDecoder();

  const pumpStderr = (async () => {
    let buffer = "";
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      const chunk = decoder.decode(value, { stream: true });
      stderrChunks.push(chunk);
      buffer += chunk;
      if (!approved) {
        const match = DEVICE_CODE_RE.exec(buffer);
        if (match?.[1]) {
          approved = true;
          const userCode = match[1];
          // Better Auth's device flow requires the signed-in session to claim
          // the code via GET /api/auth/device before approving it.
          await expectStatus(
            await owner.request(
              `/api/auth/device?user_code=${encodeURIComponent(userCode)}`
            ),
            200
          );
          await expectStatus(
            await owner.json("/api/auth/device/approve", "POST", {
              userCode,
            }),
            200
          );
        }
      }
    }
  })();

  const [stdout, code] = await Promise.all([
    new Response(child.stdout).text(),
    child.exited,
    pumpStderr,
  ]);

  if (code !== 0 || !approved) {
    throw new Error(
      `dit login failed (code=${code}, approved=${approved})\nstdout: ${stdout}\nstderr: ${stderrChunks.join("")}`
    );
  }
}

async function step<T>(name: string, run: () => Promise<T>): Promise<T> {
  const result = await run();
  console.log(`ok   ${name}`);
  return result;
}

if (!(await Bun.file(ditBin).exists())) {
  throw new Error(
    `dit binary not found at ${ditBin}; build it first with: cargo build --manifest-path dit/Cargo.toml --bin dit`
  );
}
if (!(await Bun.file(ditProjammrBin).exists())) {
  throw new Error(
    `dit-projammr binary not found at ${ditProjammrBin}; build it first with: cargo build --manifest-path Cargo.toml --bin dit-projammr`
  );
}

let serverProcess: ReturnType<typeof Bun.spawn> | null = null;
const workDir = await mkdtemp(join(tmpdir(), "projammr-dit-e2e-"));
const configDir = join(workDir, "config");
const projectDir = join(workDir, "Integration Project");
const cloneDir = join(workDir, "Cloned Project");
let loggedIn = false;

try {
  if (!externalApiUrl) {
    serverProcess = Bun.spawn(["bun", "dist/server.js"], {
      cwd: join(repoRoot, "apps/server"),
      env: {
        ...process.env,
        PORT: String(spawnedPort),
        BASE_URL: apiUrl,
        BETTER_AUTH_URL: apiUrl,
        CLIENT_URL: apiUrl,
        TRUSTED_ORIGINS: apiUrl,
        MCP_DISABLED: "1",
      },
      stdout: "inherit",
      stderr: "inherit",
    });
  }

  await step("server is healthy", waitForHealth);

  const owner = new Session();
  const stamp = Date.now();
  const password = crypto.randomUUID();

  await step("sign up first admin account", async () => {
    await expectStatus(
      await owner.json("/api/auth/sign-up/email", "POST", {
        name: "dit CI Owner",
        email: `dit-ci-${stamp}@example.com`,
        password,
      }),
      200
    );
  });

  const projectName = `dit Integration ${stamp}`;
  const projectId = await step("create target project", async () => {
    const response = await expectStatus(
      await owner.json("/api/projects", "POST", {
        name: projectName,
        links: [],
      }),
      201
    );
    return ((await response.json()) as { id: number }).id;
  });

  await step(
    "verify /api/dit/v1/limits and /api/uploads/limits contracts",
    async () => {
      const hubResp = await expectStatus(
        await owner.request("/api/dit/v1/limits", {
          headers: { "X-Dit-Protocol-Version": "1" },
        }),
        200
      );
      assert(
        hubResp.headers.get("X-Dit-Protocol-Version") === "1",
        `expected X-Dit-Protocol-Version: 1, got ${hubResp.headers.get("X-Dit-Protocol-Version")}`
      );
      const hubLimits = (await hubResp.json()) as {
        protocolVersion: number;
        maxBytes: number;
      };
      assert(
        hubLimits.protocolVersion === 1,
        `invalid protocolVersion: ${hubLimits.protocolVersion}`
      );
      assert(
        hubLimits.maxBytes > 0,
        `invalid hub maxBytes: ${hubLimits.maxBytes}`
      );

      const response = await expectStatus(
        await owner.request("/api/uploads/limits"),
        200
      );
      const limits = (await response.json()) as {
        maxBytes: number;
        audioTypes: string[];
      };
      assert(limits.maxBytes > 0, `invalid maxBytes: ${limits.maxBytes}`);
      assert(
        Array.isArray(limits.audioTypes) && limits.audioTypes.length > 0,
        `invalid audioTypes: ${JSON.stringify(limits.audioTypes)}`
      );
    }
  );

  await Bun.write(join(projectDir, "Demo.als"), minimalAls(124));

  await step("authenticate dit via OAuth 2.0 device flow", async () => {
    await loginDit(owner, { cwd: workDir, configDir });
    loggedIn = true;
  });

  await step("dit whoami confirms signed-in session", async () => {
    const { stdout } = await runDit(["whoami", "--json"], {
      cwd: workDir,
      configDir,
    });
    const whoami = JSON.parse(stdout) as { instance: string };
    assert(
      whoami.instance.replace(/\/$/, "") === apiUrl,
      `expected instance ${apiUrl}, got ${whoami.instance}`
    );
  });

  await step("dit init records initial save locally", async () => {
    await runDit(["init", "--json"], {
      cwd: projectDir,
      configDir,
    });
  });

  await step(
    "dit commit and `dit projammr push --project` bind and push to apps/server",
    async () => {
      await runDit(
        ["commit", "-m", "Initial integration commit", "--no-push", "--json"],
        {
          cwd: projectDir,
          configDir,
        }
      );
      const { stdout } = await runDit(
        ["projammr", "push", "--project", projectName, "--json"],
        {
          cwd: projectDir,
          configDir,
        }
      );
      const result = JSON.parse(stdout) as {
        bound?: { project: string; repoId: number };
        refused?: string;
      };
      assert(
        !result.refused,
        `initial dit projammr push was refused: ${result.refused}`
      );
      assert(
        result.bound !== undefined,
        `initial dit projammr push reported no binding: ${stdout}`
      );
    }
  );

  const { repoId, sessionId } = await step(
    "server persists pushed session and repo commits",
    async () => {
      const reposResponse = await expectStatus(
        await owner.request(`/api/projects/${projectId}/repos`),
        200
      );
      const repos = (await reposResponse.json()) as { id: number }[];
      assert(
        repos.length === 1 && repos[0] !== undefined,
        `expected 1 pushed repo, got ${repos.length}`
      );
      const pushedRepoId = repos[0].id;

      const sessionsResponse = await expectStatus(
        await owner.request(`/api/projects/${projectId}/sessions`),
        200
      );
      const sessions = (await sessionsResponse.json()) as {
        id: number;
        name: string;
      }[];
      const demoSession = sessions.find((session) =>
        session.name.includes("Demo")
      );
      assert(
        demoSession !== undefined,
        `expected Demo session in ${JSON.stringify(sessions)}`
      );

      const commitsResponse = await expectStatus(
        await owner.request(`/api/sessions/${demoSession.id}/commits`),
        200
      );
      const commits = (await commitsResponse.json()) as { message: string }[];
      assert(
        Array.isArray(commits) &&
          commits.some(
            (commit) => commit.message === "Initial integration commit"
          ),
        `expected pushed commit in ${JSON.stringify(commits)}`
      );
      return { repoId: pushedRepoId, sessionId: demoSession.id };
    }
  );

  await step("dit clone round-trips pushed history from server", async () => {
    await runDit(["clone", String(repoId), cloneDir, "--json"], {
      cwd: workDir,
      configDir,
    });
    assert(
      await Bun.file(join(cloneDir, "Demo.als")).exists(),
      "cloned Demo.als missing"
    );
    const { stdout } = await runDit(["log", "--json"], {
      cwd: cloneDir,
      configDir,
    });
    assert(
      stdout.includes("Initial integration commit"),
      `expected commit in cloned log: ${stdout}`
    );
  });

  // Update the set and push a second commit to verify incremental push.
  await writeFile(join(projectDir, "Demo.als"), minimalAls(128));
  await step("second dit commit pushes incremental revision", async () => {
    const { stdout } = await runDit(
      ["commit", "-m", "Bump tempo to 128", "--json"],
      {
        cwd: projectDir,
        configDir,
      }
    );
    const result = JSON.parse(stdout) as {
      pushed?: unknown;
      pushError?: string;
    };
    assert(
      !result.pushError,
      `second dit commit failed to push: ${result.pushError}`
    );
    assert(
      result.pushed !== undefined,
      `second dit commit reported no push result: ${stdout}`
    );

    const commitsResponse = await expectStatus(
      await owner.request(`/api/sessions/${sessionId}/commits`),
      200
    );
    const commits = (await commitsResponse.json()) as { message: string }[];
    assert(
      Array.isArray(commits) &&
        commits.some((commit) => commit.message === "Bump tempo to 128"),
      `expected second pushed commit in ${JSON.stringify(commits)}`
    );
  });

  console.log("dit live integration passed");
} finally {
  if (loggedIn) {
    await runDit(["logout"], { cwd: workDir, configDir }).catch(() => {});
  }
  if (serverProcess) {
    serverProcess.kill();
    await serverProcess.exited.catch(() => {});
  }
  await rm(workDir, { recursive: true, force: true }).catch(() => {});
}
