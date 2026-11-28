import { afterEach, describe, expect, it, spyOn } from "bun:test";
import { app } from "./app.js";
import { db } from "./db/index.js";
import { betterAuthUrl, mcpResource, trustedOrigins } from "./lib/env.js";
import { appVersion } from "./lib/version.js";
import { authUrl, baseUrl, setupSuite } from "./test/fixtures.js";

const suite = setupSuite("Origins");
const { requireProject, request } = suite;

const nodeEnv = process.env.NODE_ENV;

afterEach(() => {
  process.env.NODE_ENV = nodeEnv;
});

describe("production exposure of docs and OpenAPI", () => {
  it("hides /api/docs and requires a session for API and auth specs in production", async () => {
    requireProject();
    process.env.NODE_ENV = "production";

    expect((await app.request("/api/docs")).status).toBe(404);
    expect((await app.request("/api/openapi")).status).toBe(401);

    for (const path of [
      "/api/auth/openapi",
      "/api/auth/open-api/generate-schema",
      "/api/auth/reference",
    ]) {
      expect((await app.request(path)).status, path).toBe(401);
    }

    const signedIn = await request("owner", "/auth/openapi");
    expect(signedIn.status).toBe(200);
  });

  it("serves OpenAPI specs outside production so typegen can read them", async () => {
    const api = await app.request("/api/openapi");
    expect(api.status).toBe(200);
    expect((await api.json()).openapi).toBeTruthy();

    const auth = await app.request("/api/auth/openapi");
    expect(auth.status).toBe(200);
    expect((await auth.json()).paths).toBeTruthy();
  });
});

describe("request ids", () => {
  it("stamps every response and honours a caller-supplied id", async () => {
    const generated = await app.request("/api/health");
    expect(generated.headers.get("X-Request-Id")).toBeTruthy();

    const supplied = await app.request("/api/health", {
      headers: { "X-Request-Id": "id-from-the-caller" },
    });
    expect(supplied.headers.get("X-Request-Id")).toBe("id-from-the-caller");
  });
});

describe("trusted origins", () => {
  const allowed = trustedOrigins[0]!;

  it("echoes a trusted origin with credentials and rejects unknown origins on requests and preflight", async () => {
    requireProject();

    const trusted = await request("viewer", `/projects/${suite.projectId}`, {
      headers: { Origin: allowed },
    });
    expect(trusted.headers.get("access-control-allow-origin")).toBe(allowed);
    expect(trusted.headers.get("access-control-allow-credentials")).toBe(
      "true"
    );

    const untrusted = await request("viewer", `/projects/${suite.projectId}`, {
      headers: { Origin: "https://evil.test" },
    });
    expect(untrusted.headers.get("access-control-allow-origin")).toBeNull();

    const preflight = (origin: string) =>
      app.request(`${baseUrl}/projects/${suite.projectId}`, {
        method: "OPTIONS",
        headers: {
          Origin: origin,
          "Access-Control-Request-Method": "GET",
        },
      });

    expect(
      (await preflight(allowed)).headers.get("access-control-allow-origin")
    ).toBe(allowed);
    expect(
      (await preflight("https://evil.test")).headers.get(
        "access-control-allow-origin"
      )
    ).toBeNull();
  });
});

describe("health", () => {
  it("answers a caller with no session", async () => {
    const res = await app.request(`${baseUrl}/health`);

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.status).toBe("ok");
    expect(body.db).toBe(true);
    expect(body.media).toEqual({ ffmpeg: true });
    expect(typeof body.queue).toBe("number");
    expect(body.version).toBe(appVersion);
  });

  it("answers 503 when the database is unreachable", async () => {
    const execute = spyOn(db, "execute").mockRejectedValue(
      new Error("connection refused")
    );

    const res = await app.request(`${baseUrl}/health`);

    expect(res.status).toBe(503);
    const body = await res.json();
    expect(body.status).toBe("degraded");
    expect(body.db).toBe(false);
    expect(body.version).toBe(appVersion);

    execute.mockRestore();
  });
});

describe("OAuth discovery", () => {
  it("serves both MCP protected-resource and authorization-server metadata at the root", async () => {
    const resource = await app.request(
      "/.well-known/oauth-protected-resource/api/mcp"
    );
    expect(resource.status).toBe(200);
    const resourceBody = await resource.json();
    expect(resourceBody.resource).toBe(mcpResource);
    expect(resourceBody.authorization_servers).toEqual([
      `${betterAuthUrl}/api/auth`,
    ]);
    expect(resourceBody.scopes_supported).toEqual(["read", "write"]);

    const server = await app.request(
      "/.well-known/oauth-authorization-server/api/auth"
    );
    expect(server.status).toBe(200);
    const serverBody = await server.json();
    expect(serverBody.issuer).toBe(`${betterAuthUrl}/api/auth`);
    expect(serverBody.registration_endpoint).toBe(
      `${betterAuthUrl}/api/auth/oauth2/register`
    );
  });
});

describe("OAuth client registration", () => {
  // Registration is open to anyone, so a caller gets five a minute.
  it("refuses the sixth registration in a minute", async () => {
    const register = () =>
      app.request(`${baseUrl}${authUrl}/oauth2/register`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Forwarded-For": "10.9.9.1",
        },
        body: JSON.stringify({
          client_name: "Registration limit",
          application_type: "native",
          redirect_uris: ["http://localhost:1/callback"],
          token_endpoint_auth_method: "none",
        }),
      });

    for (let i = 0; i < 5; i += 1) {
      expect((await register()).status).toBe(201);
    }
    expect((await register()).status).toBe(429);
  });
});
