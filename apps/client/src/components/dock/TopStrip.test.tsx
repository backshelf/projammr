import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it, mock } from "bun:test";

mock.module("server-only", () => ({}));

const { TopStripFallback } = await import("./TopStrip");

afterEach(cleanup);

describe("TopStripFallback", () => {
  it("reserves top safe-area inset plus 44px bar height online and collapses inset offline", () => {
    const { container } = render(<TopStripFallback />);

    const strip = container.firstElementChild as HTMLElement;
    const classes = strip.className.split(/\s+/);
    expect(classes).toContain("min-h-[calc(2.75rem+env(safe-area-inset-top))]");
    expect(classes).toContain("pt-[env(safe-area-inset-top)]");
    expect(classes).toContain("[[data-offline]_&]:pt-0");
    expect(classes).toContain("[[data-offline]_&]:min-h-11");
    expect(strip.querySelector(".h-11")).not.toBeNull();
  });
});
