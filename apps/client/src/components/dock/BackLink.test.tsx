import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, describe, expect, it, mock } from "bun:test";
import { stubGlobal, unstubAllGlobals } from "@workspace/test/globals";
import type { ComponentProps } from "react";

const back = mock(() => {});

mock.module("next/link", () => ({
  __esModule: true,
  default: function StubLink({
    href,
    children,
    ...rest
  }: ComponentProps<"a"> & { href: unknown; prefetch?: boolean }) {
    const props = { ...rest };
    delete props.prefetch;
    return (
      <a href={typeof href === "string" ? href : ""} {...props}>
        {children}
      </a>
    );
  },
  useLinkStatus: () => ({ pending: false }),
}));
mock.module("next/navigation", () => ({
  useRouter: () => ({ back }),
  usePathname: () => "/profile",
}));

const { BackLink, canNavigateBackInApp } = await import("./BackLink");

afterEach(() => {
  cleanup();
  back.mockClear();
  unstubAllGlobals();
});

describe("BackLink", () => {
  it("uses router.back() when Navigation API reports a same-origin previous entry", () => {
    const origin =
      window.location.origin === "null"
        ? "https://projammr.test"
        : window.location.origin;
    if (window.location.origin === "null") {
      window.location.href = `${origin}/profile`;
    }
    stubGlobal("navigation", {
      currentEntry: { index: 1, url: `${origin}/profile` },
      entries: () => [
        { index: 0, url: `${origin}/project/7` },
        { index: 1, url: `${origin}/profile` },
      ],
    });

    expect(canNavigateBackInApp()).toBe(true);
    render(<BackLink href="/project/7" />);
    const link = screen.getByRole("link", { name: "Back" });
    expect(link.className).toContain("select-none");

    act(() => {
      fireEvent.click(link);
    });
    expect(back).toHaveBeenCalledTimes(1);
  });

  it("falls back to explicit href on cold landings", () => {
    stubGlobal("navigation", {
      currentEntry: { index: 0, url: `${window.location.origin}/profile` },
      entries: () => [{ index: 0, url: `${window.location.origin}/profile` }],
    });

    expect(canNavigateBackInApp()).toBe(false);
    render(<BackLink href="/project/7" />);
    const link = screen.getByRole("link", { name: "Back" });
    expect(link.getAttribute("href")).toBe("/project/7");

    act(() => {
      fireEvent.click(link);
    });
    expect(back).not.toHaveBeenCalled();
  });
});
