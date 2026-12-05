import { stubGlobal, unstubAllGlobals } from "@workspace/test/globals";
import { afterEach, describe, expect, it, mock } from "bun:test";
import { NextRequest } from "next/server";

mock.module("next/headers", () => ({
  headers: async () => new Headers({ cookie: "session=secret" }),
}));

const { GET: mediaGet } = await import("./route");
const { proxyShareMedia } = await import("@/lib/share-proxy");

afterEach(() => {
  unstubAllGlobals();
});

describe("/media/[...path] proxy", () => {
  it("blocks encoded and raw dot-segment or slash traversal with 400 before fetching upstream", async () => {
    const fetchMock = mock(async () => new Response("ok"));
    stubGlobal("fetch", fetchMock);

    for (const segments of [
      ["..", "api", "me"],
      ["%2e%2e", "api", "me"],
      ["%2E%2E", "api", "me"],
      ["images", ".", "x.png"],
      ["images", "a/b.png"],
      ["images", "a%2fb.png"],
      ["images", "a\\b.png"],
      ["images", "%E0%A4%A"],
    ]) {
      const req = new NextRequest("http://localhost:3000/media/test");
      const res = await mediaGet(req, {
        params: Promise.resolve({ path: segments }),
      });
      expect(res.status).toBe(400);
    }

    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("forwards ?format=, Range, conditional headers, and X-Forwarded-For unchanged and preserves CSP", async () => {
    const seenUrls: string[] = [];
    let capturedHeaders: Headers | undefined;
    stubGlobal(
      "fetch",
      mock(async (url: string | URL, init?: RequestInit) => {
        seenUrls.push(String(url));
        capturedHeaders = new Headers(init?.headers);
        return new Response("bytes", {
          status: 200,
          headers: {
            "content-type": "image/avif",
            "content-security-policy":
              "sandbox; default-src 'none'; frame-ancestors 'none'",
          },
        });
      })
    );

    const req = new NextRequest(
      "http://localhost:3000/media/images/abc.jpg?w=640&format=avif",
      {
        headers: {
          range: "bytes=0-4",
          "if-none-match": '"etag-1"',
          "x-forwarded-for": "203.0.113.5",
        },
      }
    );
    const res = await mediaGet(req, {
      params: Promise.resolve({ path: ["images", "abc.jpg"] }),
    });

    expect(res.status).toBe(200);
    expect(seenUrls[0]).toContain("/static/images/abc.jpg");
    expect(seenUrls[0]).toContain("w=640");
    expect(seenUrls[0]).toContain("format=avif");
    expect(capturedHeaders?.get("cookie")).toBe("session=secret");
    expect(capturedHeaders?.get("range")).toBe("bytes=0-4");
    expect(capturedHeaders?.get("if-none-match")).toBe('"etag-1"');
    expect(capturedHeaders?.get("x-forwarded-for")).toBe("203.0.113.5");
    expect(res.headers.get("content-security-policy")).toBe(
      "sandbox; default-src 'none'; frame-ancestors 'none'"
    );

    // Falls back to sandbox CSP even when upstream omits the header.
    stubGlobal(
      "fetch",
      mock(async () => new Response("bytes", { status: 200 }))
    );
    const fallbackRes = await mediaGet(req, {
      params: Promise.resolve({ path: ["images", "abc.jpg"] }),
    });
    expect(fallbackRes.headers.get("content-security-policy")).toContain(
      "sandbox; default-src 'none'"
    );
  });
});

describe("proxyShareMedia", () => {
  it("blocks dot-segment traversal and preserves Content-Security-Policy", async () => {
    const fetchMock = mock(
      async () =>
        new Response("audio", {
          status: 200,
          headers: {
            "content-type": "audio/flac",
            "content-security-policy":
              "sandbox; default-src 'none'; frame-ancestors 'none'",
          },
        })
    );
    stubGlobal("fetch", fetchMock);

    const req = new NextRequest("http://localhost:3000/share/tok/stream");
    const bad = await proxyShareMedia(req, "../admin/stream", "GET", []);
    expect(bad.status).toBe(400);
    const badEncoded = await proxyShareMedia(req, "%2e%2e/stream", "GET", []);
    expect(badEncoded.status).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();

    const good = await proxyShareMedia(req, "tok123/stream", "GET", []);
    expect(good.status).toBe(200);
    expect(good.headers.get("content-security-policy")).toBe(
      "sandbox; default-src 'none'; frame-ancestors 'none'"
    );
  });
});
