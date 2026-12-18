/**
 * Live `dit-conformance` <-> `apps/server` hub protocol conformance check.
 *
 * Boots `apps/server` against PostgreSQL (unless `DIT_API_URL` is provided),
 * signs up an owner account, mints a real Bearer token via the RFC 8628 device
 * grant, writes it to a temporary `--token-file`, and runs the compiled
 * `dit-conformance` binary against the server.
 *
 * Usage:
 *   DIT_CONFORMANCE_BIN=packages/dit/target/debug/dit-conformance bun apps/e2e/src/dit-conformance.ts
 *
 * Environment:
 *   DIT_API_URL          Use an already running server instead of spawning apps/server.
 *   DIT_CONFORMANCE_BIN  Path to the compiled `dit-conformance` binary.
 *   DIT_CONFORMANCE_PORT Port to bind when spawning apps/server (default: 18089).
 */
import { chmod, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const repoRoot = resolve(import.meta.dir, "../../..");
const defaultBin = join(
  repoRoot,
  "packages/dit/target/debug",
  process.platform === "win32" ? "dit-conformance.exe" : "dit-conformance"
);
const conformanceBin = resolve(process.env.DIT_CONFORMANCE_BIN ?? defaultBin);
const spawnedPort = Number(process.env.DIT_CONFORMANCE_PORT ?? 18089);
const externalApiUrl = process.env.DIT_API_URL?.replace(/\/$/, "");
const apiUrl = externalApiUrl ?? `http://127.0.0.1:${spawnedPort}`;

const HEALTH_ATTEMPTS = 60;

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

/** Issues and approves an RFC 8628 device grant and returns the Bearer access token. */
async function mintBearerToken(owner: Session): Promise<string> {
  const codeResp = await expectStatus(
    await fetch(`${apiUrl}/api/auth/device/code`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Device-Name": "dit-conformance-ci",
      },
      body: JSON.stringify({ client_id: "dit" }),
    }),
    200
  );
  const { device_code: deviceCode, user_code: userCode } =
    (await codeResp.json()) as {
      device_code: string;
      user_code: string;
    };

  await expectStatus(
    await owner.request(
      `/api/auth/device?user_code=${encodeURIComponent(userCode)}`
    ),
    200
  );
  await expectStatus(
    await owner.json("/api/auth/device/approve", "POST", { userCode }),
    200
  );

  const tokenResp = await expectStatus(
    await fetch(`${apiUrl}/api/auth/device/token`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Device-Name": "dit-conformance-ci",
      },
      body: JSON.stringify({
        grant_type: "urn:ietf:params:oauth:grant-type:device_code",
        device_code: deviceCode,
        client_id: "dit",
      }),
    }),
    200
  );
  const { access_token: accessToken } = (await tokenResp.json()) as {
    access_token: string;
  };
  if (!accessToken) {
    throw new Error("device token exchange returned empty access_token");
  }
  return accessToken;
}

if (!(await Bun.file(conformanceBin).exists())) {
  throw new Error(
    `dit-conformance binary not found at ${conformanceBin}; build it first with: cargo build --manifest-path packages/dit/Cargo.toml --bin dit-conformance`
  );
}

let serverProcess: ReturnType<typeof Bun.spawn> | null = null;
const workDir = await mkdtemp(join(tmpdir(), "projammr-dit-conformance-"));
const tokenFile = join(workDir, "token.txt");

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

  await waitForHealth();

  const owner = new Session();
  const stamp = Date.now();
  const password = crypto.randomUUID();

  await expectStatus(
    await owner.json("/api/auth/sign-up/email", "POST", {
      name: "dit Conformance Owner",
      email: `dit-conformance-${stamp}@example.com`,
      password,
    }),
    200
  );

  const projectResp = await expectStatus(
    await owner.json("/api/projects", "POST", {
      name: `dit Conformance ${stamp}`,
      links: [],
    }),
    201
  );
  const { id: projectId } = (await projectResp.json()) as { id: number };

  const token = await mintBearerToken(owner);
  await writeFile(tokenFile, `${token}\n`, "utf8");
  if (process.platform !== "win32") {
    await chmod(tokenFile, 0o600);
  }

  const child = Bun.spawn(
    [
      conformanceBin,
      apiUrl,
      "--token-file",
      tokenFile,
      "--project-id",
      String(projectId),
    ],
    {
      cwd: repoRoot,
      stdout: "inherit",
      stderr: "inherit",
    }
  );
  const exitCode = await child.exited;
  if (exitCode !== 0) {
    process.exitCode = exitCode;
  }
} finally {
  if (serverProcess) {
    serverProcess.kill();
    await serverProcess.exited.catch(() => {});
  }
  await rm(workDir, { recursive: true, force: true }).catch(() => {});
}
