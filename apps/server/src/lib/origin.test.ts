import { describe, expect, it } from "bun:test";
import { trustedOrigins } from "./env.js";
import { isAllowedOrigin, sameOrigin } from "./origin.js";

function req(url: string, headers: Record<string, string>): Request {
  return new Request(url, { headers });
}

describe("sameOrigin", () => {
  it("matches when origin scheme and case-folded host match the request", () => {
    expect(
      sameOrigin(
        req("http://localhost:8080/api/auth/sign-in/email", {
          origin: "http://localhost:8080",
          host: "localhost:8080",
        }),
        0
      )
    ).toBe("http://localhost:8080");

    // Case-insensitive Host and Origin normalize to lowercase origin.
    expect(
      sameOrigin(
        req("https://api.test/api/assets/upload", {
          origin: "https://API.TEST",
          host: "Api.Test",
        }),
        0
      )
    ).toBe("https://api.test");

    // Explicit default port on Host normalizes to match URL.origin.
    expect(
      sameOrigin(
        req("https://api.test/api/assets/upload", {
          origin: "https://api.test",
          host: "api.test:443",
        }),
        0
      )
    ).toBe("https://api.test");
  });

  it("honors X-Forwarded-Proto only when trusted proxy hops > 0", () => {
    const proxied = req("http://api:8080/api/assets/upload", {
      origin: "https://studio.ts.net",
      host: "studio.ts.net",
      "x-forwarded-proto": "https",
    });
    expect(sameOrigin(proxied, 1)).toBe("https://studio.ts.net");
    // Without a trusted proxy, X-Forwarded-Proto is ignored and scheme mismatches.
    expect(sameOrigin(proxied, 0)).toBeNull();

    // Rightmost trusted hop wins over a client-spoofed prefix.
    const spoofed = req("http://api:8080/api/assets/upload", {
      origin: "http://studio.ts.net",
      host: "studio.ts.net",
      "x-forwarded-proto": "http, https",
    });
    expect(sameOrigin(spoofed, 1)).toBeNull();
  });

  it("rejects mismatched schemes, non-HTTP schemes, foreign hosts, mismatched ports, and missing headers", () => {
    expect(
      sameOrigin(
        req("https://api.test/api/auth/sign-in/email", {
          origin: "http://api.test",
          host: "api.test",
        }),
        0
      )
    ).toBeNull();
    expect(
      sameOrigin(
        req("http://api.test/api/auth/sign-in/email", {
          origin: "https://api.test",
          host: "api.test",
        }),
        0
      )
    ).toBeNull();
    expect(
      sameOrigin(
        req("http://localhost:8080/api/auth/sign-in/email", {
          origin: "javascript://localhost:8080",
          host: "localhost:8080",
        }),
        0
      )
    ).toBeNull();
    expect(
      sameOrigin(
        req("http://localhost:8080/api/auth/sign-in/email", {
          origin: "https://evil.test",
          host: "localhost:8080",
        }),
        0
      )
    ).toBeNull();
    expect(
      sameOrigin(
        req("http://localhost:8080/api/auth/sign-in/email", {
          origin: "http://localhost:8080",
          host: "localhost",
        }),
        0
      )
    ).toBeNull();
    expect(
      sameOrigin(
        req("http://localhost:8080/api/auth/sign-in/email", {
          host: "localhost:8080",
        }),
        0
      )
    ).toBeNull();
    expect(
      sameOrigin(
        req("http://localhost:8080/api/auth/sign-in/email", {
          origin: "not a url",
          host: "localhost:8080",
        }),
        0
      )
    ).toBeNull();
    expect(sameOrigin(undefined, 0)).toBeNull();
  });
});

describe("isAllowedOrigin", () => {
  it("allows configured trusted origins and same-origin alternate hostnames", () => {
    const trusted = trustedOrigins[0]!;
    expect(isAllowedOrigin(trusted)).toBe(true);
    expect(isAllowedOrigin(trusted.toUpperCase())).toBe(true);

    const lanReq = req("http://192.168.1.50:8080/api/assets/upload", {
      origin: "http://192.168.1.50:8080",
      host: "192.168.1.50:8080",
    });
    expect(isAllowedOrigin("http://192.168.1.50:8080", lanReq, 0)).toBe(true);
    expect(isAllowedOrigin("https://192.168.1.50:8080", lanReq, 0)).toBe(false);
    expect(isAllowedOrigin("http://evil.example", lanReq, 0)).toBe(false);
  });
});
