import { describe, expect, it } from "bun:test";

import { cn } from "./utils";

describe("cn", () => {
  it("keeps custom type-scale and shadow-lift tokens alongside colour tokens while overriding within each group", () => {
    expect(cn("text-small", "text-ink")).toBe("text-small text-ink");
    expect(cn("text-subtitle", "text-title")).toBe("text-title");
    expect(cn("shadow-menu", "shadow-art")).toBe("shadow-menu shadow-art");
    expect(cn("shadow-overlay", "shadow-none")).toBe("shadow-none");
    expect(cn("shadow-overlay", "shadow-float")).toBe("shadow-float");
  });
});
