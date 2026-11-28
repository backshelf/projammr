import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { describe, expect, it } from "bun:test";
import { jsonErrorHandler } from "../lib/http.js";
import { redirectLogs } from "../lib/log.js";
import { trustedOrigins } from "../lib/env.js";
import { csrfProtection, isTrustedOrigin } from "./trusted-origin.js";

const trusted = trustedOrigins[0]!;
const foreign = "https://evil.example";

function protectedApp() {
  const app = new Hono();
  app.use("*", csrfProtection);
  app.post("/form", (c) => c.text("ok"));
  app.patch("/form", (c) => c.text("ok"));
  app.delete("/form", (c) => c.text("ok"));
  app.post("/boom", () => {
    throw new HTTPException(400, { message: "downstream failure" });
  });
  app.onError(jsonErrorHandler);
  return app;
}

const formPost = (headers: Record<string, string>) => ({
  method: "POST",
  headers: { "Content-Type": "multipart/form-data; boundary=x", ...headers },
});

describe("isTrustedOrigin", () => {
  it("matches trusted origins case-insensitively and refuses foreign origins", () => {
    expect(isTrustedOrigin(trusted)).toBe(true);
    expect(isTrustedOrigin(trusted.toUpperCase())).toBe(true);
    expect(isTrustedOrigin(foreign)).toBe(false);
  });
});

describe("csrfProtection", () => {
  it("allows trusted-origin form and bodyless cookie requests and refuses foreign or missing origins", async () => {
    const app = protectedApp();
    expect(
      (
        await app.request(
          "/form",
          formPost({ Origin: trusted, Cookie: "session=1" })
        )
      ).status
    ).toBe(200);
    for (const method of ["POST", "PATCH", "DELETE"]) {
      expect(
        (
          await app.request("/form", {
            method,
            headers: { Origin: trusted, Cookie: "session=1" },
          })
        ).status,
        method
      ).toBe(200);
    }

    expect(
      (
        await app.request(
          "/form",
          formPost({ Origin: foreign, Cookie: "session=1" })
        )
      ).status
    ).toBe(403);
    expect(
      (
        await app.request("/form", {
          method: "POST",
          headers: { Origin: foreign, Cookie: "session=1" },
        })
      ).status
    ).toBe(403);
    expect(
      (
        await app.request("/form", {
          method: "POST",
          headers: { Cookie: "session=1" },
        })
      ).status
    ).toBe(403);
  });

  it("skips CSRF check for JSON bodies, bearer-token callers, and cookie-less requests", async () => {
    const app = protectedApp();
    expect(
      (
        await app.request("/form", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Origin: foreign,
            Cookie: "session=1",
          },
          body: "{}",
        })
      ).status
    ).toBe(200);

    expect(
      (
        await app.request(
          "/form",
          formPost({ Origin: foreign, Authorization: "Bearer test-token" })
        )
      ).status
    ).toBe(200);

    expect(
      (await app.request("/form", formPost({ Origin: foreign }))).status
    ).toBe(200);
  });

  it("propagates downstream handler errors untouched rather than misreporting them as refused origins", async () => {
    const app = protectedApp();
    const lines: string[] = [];
    const restore = redirectLogs((line) => lines.push(line));
    try {
      const res = await app.request(
        "/boom",
        formPost({ Origin: trusted, Cookie: "session=1" })
      );
      expect(res.status).toBe(400);
    } finally {
      restore();
    }
    expect(lines.some((line) => line.includes("refused origin"))).toBe(false);
  });
});
