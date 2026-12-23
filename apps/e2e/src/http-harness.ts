/**
 * Shared HTTP session, response assertion, health polling, and local server
 * lifecycle helpers for the E2E runners in `apps/e2e/src/`.
 *
 * Uses Bun built-ins only so standalone runners such as `smoke.ts` can execute
 * with nothing but Bun installed.
 */
import { join } from "node:path";

interface SessionOptions {
  ca?: string | undefined;
  origin?: string | undefined;
}

interface ExpectStatusOptions {
  maxBodyLength?: number;
  createError?: (message: string) => Error;
}

interface WaitForHealthOptions {
  attempts?: number;
  delayMs?: number;
}

interface StartLocalServerOptions {
  repoRoot: string;
  env: Record<string, string>;
}

interface LocalServerHandle {
  stop: () => Promise<void>;
}

const DEFAULT_HEALTH_ATTEMPTS = 60;
const DEFAULT_HEALTH_DELAY_MS = 500;
const DEFAULT_MAX_BODY_LENGTH = 400;

/** A signed-in caller's cookies, as the browser would resend them. */
export class Session {
  private cookies = new Map<string, string>();
  private readonly baseUrl: string;
  private readonly origin: string;
  private readonly ca: string | undefined;

  constructor(baseUrl: string, options: SessionOptions = {}) {
    this.baseUrl = baseUrl.replace(/\/$/, "");
    this.origin = options.origin ?? this.baseUrl;
    this.ca = options.ca;
  }

  async request(path: string, init: RequestInit = {}): Promise<Response> {
    const headers = new Headers(init.headers);
    headers.set("Origin", this.origin);
    if (this.cookies.size > 0) {
      headers.set(
        "Cookie",
        [...this.cookies].map(([name, value]) => `${name}=${value}`).join("; ")
      );
    }
    const response = await fetch(`${this.baseUrl}${path}`, {
      ...init,
      headers,
      ...(this.ca ? { tls: { ca: this.ca } } : {}),
    });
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

export async function expectStatus(
  response: Response,
  status: number,
  options: ExpectStatusOptions = {}
): Promise<Response> {
  if (response.status !== status) {
    const {
      maxBodyLength = DEFAULT_MAX_BODY_LENGTH,
      createError = (message: string) => new Error(message),
    } = options;
    const body = await response.text();
    throw createError(
      `${response.url} answered ${response.status}, expected ${status}: ${body.slice(0, maxBodyLength)}`
    );
  }
  return response;
}

export async function waitForHealth(
  baseUrl: string,
  options: WaitForHealthOptions = {}
): Promise<void> {
  const normalizedUrl = baseUrl.replace(/\/$/, "");
  const {
    attempts = DEFAULT_HEALTH_ATTEMPTS,
    delayMs = DEFAULT_HEALTH_DELAY_MS,
  } = options;
  let lastError = "no response";
  for (let attempt = 0; attempt < attempts; attempt++) {
    try {
      const response = await fetch(`${normalizedUrl}/api/health`);
      if (response.ok) return;
      lastError = `HTTP ${response.status}`;
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error);
    }
    await Bun.sleep(delayMs);
  }
  throw new Error(
    `server did not become healthy at ${normalizedUrl}: ${lastError}`
  );
}

export function startLocalServer(
  options: StartLocalServerOptions
): LocalServerHandle {
  const serverProcess = Bun.spawn(["bun", "dist/server.js"], {
    cwd: join(options.repoRoot, "apps/server"),
    env: {
      ...process.env,
      ...options.env,
    },
    stdout: "inherit",
    stderr: "inherit",
  });

  return {
    async stop() {
      serverProcess.kill();
      await serverProcess.exited.catch(() => {});
    },
  };
}
