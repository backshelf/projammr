import { STATIC_MEDIA_CSP } from "@/lib/proxy-target";
import { afterEach, describe, expect, it, mock } from "bun:test";
import type { NextRequest } from "next/server";

let incomingHeaders = new Headers();
mock.module("next/headers", () => ({
  headers: async () => incomingHeaders,
}));

const originalFetch = globalThis.fetch;

const { GET } = await import("./route");

function makeRequest(
  url: string,
  headers: Record<string, string> = {}
): NextRequest {
  return {
    nextUrl: new URL(url),
    headers: new Headers(headers),
  } as unknown as NextRequest;
}

afterEach(() => {
  globalThis.fetch = originalFetch;
  incomingHeaders = new Headers();
});

describe("/media/[...path] route", () => {
  it("rejects dot segments and encoded dot segments with 400 without calling upstream", async () => {
    const fetchMock = mock(async () => new Response("nope", { status: 200 }));
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    for (const badPath of [
      ["..", "secret"],
      ["%2e%2e", "secret"],
      ["images", "%2E%2E", "escape.png"],
    ]) {
      const res = await GET(makeRequest("http://localhost/media/test"), {
        params: Promise.resolve({ path: badPath }),
      });
      expect(res.status).toBe(400);
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("forwards cookie, range, conditional headers, and X-Forwarded-For unchanged and enforces STATIC_MEDIA_CSP", async () => {
    let capturedUrl = "";
    let capturedHeaders: Headers | undefined;
    globalThis.fetch = mock(async (input: unknown, init?: RequestInit) => {
      capturedUrl = String(input);
      capturedHeaders = new Headers(init?.headers);
      return new Response("bytes", {
        status: 206,
        headers: {
          "content-type": "audio/mpeg",
          "content-range": "bytes 0-4/10",
        },
      });
    }) as unknown as typeof fetch;

    incomingHeaders = new Headers({ cookie: "better-auth.session_token=ok" });
    const res = await GET(
      makeRequest("http://localhost/media/assets/a.mp3?download=1", {
        range: "bytes=0-4",
        "if-none-match": '"etag-1"',
        "x-forwarded-for": "203.0.113.5",
      }),
      { params: Promise.resolve({ path: ["assets", "a.mp3"] }) }
    );

    expect(res.status).toBe(206);
    expect(capturedUrl).toContain("/static/assets/a.mp3?download=");
    expect(capturedHeaders?.get("cookie")).toBe("better-auth.session_token=ok");
    expect(capturedHeaders?.get("range")).toBe("bytes=0-4");
    expect(capturedHeaders?.get("if-none-match")).toBe('"etag-1"');
    expect(capturedHeaders?.get("x-forwarded-for")).toBe("203.0.113.5");
    expect(res.headers.get("content-security-policy")).toBe(STATIC_MEDIA_CSP);
  });
});
