/**
 * Live `dit-conformance` <-> `apps/server` hub protocol conformance check.
 *
 * Boots `apps/server` against PostgreSQL (unless `DIT_API_URL` is provided),
 * signs up an owner account, mints a real Bearer token via the RFC 8628 device
 * grant, writes it to a temporary `--token-file`, and runs the compiled
 * `dit-conformance` binary against the server.
 *
 * Usage:
 *   bun apps/e2e/src/dit-conformance.ts
 *
 * Environment:
 *   DIT_API_URL          Use an already running server instead of spawning apps/server.
 *   DIT_CONFORMANCE_BIN  Path to the compiled `dit-conformance` binary (defaults to
 *                        installing the tag pinned in Cargo.toml into target/dit-bins/<tag>).
 *   DIT_CONFORMANCE_PORT Port to bind when spawning apps/server (default: 18089).
 */
import { chmod, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { resolveDitBinary } from "./dit-bin";
import {
  expectStatus,
  Session,
  startLocalServer,
  waitForHealth,
} from "./http-harness";

const repoRoot = resolve(import.meta.dir, "../../..");
const conformanceBin = await resolveDitBinary({
  envVars: ["DIT_CONFORMANCE_BIN"],
  packageName: "dit-conformance",
  binName: "dit-conformance",
});
const spawnedPort = Number(process.env.DIT_CONFORMANCE_PORT ?? 18089);
const externalApiUrl = process.env.DIT_API_URL?.replace(/\/$/, "");
const apiUrl = externalApiUrl ?? `http://127.0.0.1:${spawnedPort}`;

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

let server: ReturnType<typeof startLocalServer> | null = null;
const workDir = await mkdtemp(join(tmpdir(), "projammr-dit-conformance-"));
const tokenFile = join(workDir, "token.txt");

try {
  if (!externalApiUrl) {
    server = startLocalServer({
      repoRoot,
      env: {
        PORT: String(spawnedPort),
        BASE_URL: apiUrl,
        BETTER_AUTH_URL: apiUrl,
        CLIENT_URL: apiUrl,
        TRUSTED_ORIGINS: apiUrl,
        MCP_DISABLED: "1",
      },
    });
  }

  await waitForHealth(apiUrl);

  const owner = new Session(apiUrl);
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
  await server?.stop();
  await rm(workDir, { recursive: true, force: true }).catch(() => {});
}
