import { Hono } from "hono";
import { afterEach, beforeEach, describe, expect, it, mock } from "bun:test";
import { stubEnv, unstubAllEnvs } from "@workspace/test/env";

mock.module("dotenv/config", () => ({}));

async function loadSecurityHeaders(vars: Record<string, string | undefined>) {
  delete require.cache[require.resolve("../lib/env.js")];
  delete require.cache[require.resolve("./security-headers.js")];
  for (const [key, value] of Object.entries(vars)) {
    stubEnv(key, value);
  }
  return import("./security-headers.js");
}

async function headersFor(vars: Record<string, string | undefined> = {}) {
  const { securityHeaders } = await loadSecurityHeaders(vars);
  const app = new Hono();
  app.use("*", securityHeaders);
  app.get("/thing", (c) => c.text("ok"));
  const res = await app.request("/thing");
  return res.headers;
}

beforeEach(() => {
  stubEnv("BETTER_AUTH_SECRET", "test-secret");
  stubEnv("NOTES_MASTER_KEY", Buffer.alloc(32, "t").toString("base64"));
});

afterEach(() => {
  unstubAllEnvs();
});

describe("securityHeaders", () => {
  it("sets nosniff, referrer policy, and report-only CSP on every response", async () => {
    const headers = await headersFor();
    expect(headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect(headers.get("Referrer-Policy")).toBe(
      "strict-origin-when-cross-origin"
    );
    const csp = headers.get("Content-Security-Policy-Report-Only");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("'wasm-unsafe-eval'");
    expect(headers.get("Content-Security-Policy")).toBeNull();
  });

  it("sends HSTS only when TLS_MODE is acme and omits it when unset or internal", async () => {
    expect(
      (await headersFor({ TLS_MODE: undefined })).get(
        "Strict-Transport-Security"
      )
    ).toBeNull();
    expect(
      (await headersFor({ TLS_MODE: "internal" })).get(
        "Strict-Transport-Security"
      )
    ).toBeNull();
    expect(
      (await headersFor({ TLS_MODE: "acme" })).get("Strict-Transport-Security")
    ).toBe("max-age=63072000; includeSubDomains");
  });
});
