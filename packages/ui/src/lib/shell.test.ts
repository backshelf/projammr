import { PAGE, PAGE_WIDE, SCROLL } from "@workspace/ui/lib/shell";
import { describe, expect, it } from "bun:test";

describe("shell clearance", () => {
  it("reserves --dock, --keyboard, and --accessory-bar in PAGE, PAGE_WIDE, and SCROLL", () => {
    expect(PAGE).toContain(
      "pb-[calc(var(--dock,0px)+var(--keyboard,0px)+var(--accessory-bar,0px))]"
    );
    expect(PAGE_WIDE).toContain(
      "pb-[calc(var(--dock,0px)+var(--keyboard,0px)+var(--accessory-bar,0px))]"
    );
    expect(SCROLL).toContain(
      "scroll-pb-[calc(var(--dock,0px)+var(--keyboard,0px)+var(--accessory-bar,0px))]"
    );
  });
});
