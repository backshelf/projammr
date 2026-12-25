import { CANVAS } from "@/components/layout/shell";
import { describe, expect, it } from "bun:test";

describe("client layout shell", () => {
  it("reserves --dock, --keyboard, and --accessory-bar in CANVAS padding and scroll-pb", () => {
    expect(CANVAS).toContain(
      "pb-[calc(var(--dock,0px)+var(--keyboard,0px)+var(--accessory-bar,0px))]"
    );
    expect(CANVAS).toContain(
      "scroll-pb-[calc(var(--dock,0px)+var(--keyboard,0px)+var(--accessory-bar,0px))]"
    );
  });
});
