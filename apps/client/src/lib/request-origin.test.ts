import { describe, expect, it } from "bun:test";
import path from "node:path";
import { requestOrigin, requestProtocol } from "./request-origin";

const headers = (init: Record<string, string>) => new Headers(init);

describe("requestProtocol and requestOrigin", () => {
  it("takes the first forwarded proto and treats anything except https as http", () => {
    expect(requestProtocol(headers({ "x-forwarded-proto": "https" }))).toBe(
      "https"
    );
    expect(
      requestProtocol(headers({ "x-forwarded-proto": "http, https" }))
    ).toBe("http");
    expect(
      requestProtocol(headers({ "x-forwarded-proto": "HTTPS , http" }))
    ).toBe("https");
    expect(requestProtocol(headers({ host: "app.example.com" }))).toBe("http");
    expect(requestProtocol(headers({ "x-forwarded-proto": "wss" }))).toBe(
      "http"
    );
  });

  it("builds the origin from forwarded proto and host, falling back to http://localhost", () => {
    expect(
      requestOrigin(
        headers({ host: "app.example.com", "x-forwarded-proto": "https" })
      )
    ).toBe("https://app.example.com");
    expect(
      requestOrigin(
        headers({ host: "localhost:3000", "x-forwarded-proto": "http" })
      )
    ).toBe("http://localhost:3000");
    expect(requestOrigin(headers({}))).toBe("http://localhost");
  });
});

describe("build-time origins", () => {
  const roots = [
    path.resolve(import.meta.dir, ".."),
    path.resolve(import.meta.dir, "../../../../packages/api/src"),
  ];
  const self = path.resolve(import.meta.path);
  const removed = /NEXT_PUBLIC_(API_URL|BETTER_AUTH_URL)\b/;

  it("never inline NEXT_PUBLIC_API_URL or NEXT_PUBLIC_BETTER_AUTH_URL in client or api source", async () => {
    const readers: string[] = [];
    for (const root of roots) {
      let scanned = 0;
      const glob = new Bun.Glob("**/*.{ts,tsx}");
      for await (const file of glob.scan({ cwd: root, absolute: true })) {
        scanned += 1;
        if (file === self) continue;
        if (removed.test(await Bun.file(file).text())) readers.push(file);
      }
      expect(scanned).toBeGreaterThan(0);
    }
    expect(readers).toEqual([]);
  });
});
