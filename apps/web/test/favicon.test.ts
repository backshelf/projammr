import { describe, expect, it } from "bun:test";

import { GET } from "../src/pages/favicon.svg";

describe("GET /favicon.svg", () => {
  it("emits valid SVG with kebab-case fill-rule for R3 paths", async () => {
    const res = await GET({} as Parameters<typeof GET>[0]);
    expect(res.headers.get("Content-Type")).toBe("image/svg+xml");
    const svg = await res.text();
    expect(svg).toContain('viewBox="0 0 240 240"');
    expect(svg).toContain('fill-rule="evenodd"');
    expect(svg).not.toContain("fillRule=");
  });
});
