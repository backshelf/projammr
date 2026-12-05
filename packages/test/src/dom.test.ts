import "./dom";
import { describe, expect, it } from "bun:test";

describe("ReachedObserver", () => {
  it("suppresses queued microtask callbacks after unobserve or disconnect", async () => {
    const seen: Element[] = [];
    const observer = new IntersectionObserver((entries) => {
      for (const entry of entries) seen.push(entry.target);
    });

    const a = document.createElement("div");
    const b = document.createElement("div");
    observer.observe(a);
    observer.observe(b);
    observer.unobserve(a);

    await Promise.resolve();
    expect(seen).toEqual([b]);

    seen.length = 0;
    const c = document.createElement("div");
    observer.observe(c);
    observer.disconnect();

    await Promise.resolve();
    expect(seen).toEqual([]);
  });
});
