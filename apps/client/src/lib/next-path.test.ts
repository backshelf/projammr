import { describe, expect, it } from "bun:test";

import { nextPath, signInUrlFor } from "./next-path";

describe("nextPath", () => {
  it("keeps same-origin paths with query strings and normalises safe dot segments", () => {
    expect(nextPath("/device?user_code=ABCD1234")).toBe(
      "/device?user_code=ABCD1234"
    );
    expect(nextPath("/a/../b")).toBe("/b");
    expect(nextPath("/a/./b?x=1#h")).toBe("/a/b?x=1#h");
    expect(nextPath("/a/b/../../c")).toBe("/c");
  });

  it("rejects open-redirect payloads, schemes, and traversal tricks back to /", () => {
    for (const unsafe of [
      undefined,
      "",
      "https://evil.example",
      "//evil.example",
      "/\\evil.example",
      "/\\/evil.example",
      "javascript:alert(1)",
      "/\t/evil.example",
      "device",
      "/..//evil.example",
      "/.//evil.example",
      "/%2e%2e//evil.example",
      "/%2E//evil.example",
      "/a/..//evil.example",
      "/..//evil.example/x?y#z",
    ]) {
      expect(nextPath(unsafe)).toBe("/");
    }
  });
});

describe("signInUrlFor", () => {
  it("round-trips a destination path and query through nextPath unchanged", () => {
    const url = signInUrlFor("/device?user_code=ABCD1234");
    const next = new URL(url, "http://x").searchParams.get("next") ?? undefined;

    expect(url.startsWith("/sign-in?next=")).toBe(true);
    expect(nextPath(next)).toBe("/device?user_code=ABCD1234");
  });
});
