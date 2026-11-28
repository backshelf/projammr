import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, mock } from "bun:test";
import type { ReactNode } from "react";

mock.module("@/components/dock/BottomSheet", () => ({
  BottomSheet: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  SHEET_ROW: "",
  SheetCancelRow: () => null,
}));
mock.module("@workspace/ui/components/sheet", () => ({
  SheetClose: ({ children }: { children: ReactNode }) => children,
}));
mock.module("@/components/navigation/AppLink", () => ({
  AppLink: ({ href, ...props }: React.ComponentProps<"a">) => (
    <a href={href} {...props} />
  ),
}));

const { QuickCreateSheet } = await import("./QuickCreateSheet");

afterEach(cleanup);

describe("QuickCreateSheet", () => {
  it("shows project creation links only to editors while keeping New Note for viewers", () => {
    const { rerender } = render(<QuickCreateSheet projectId={4} canEdit />);
    expect(
      screen.getAllByRole("link").map((link) => ({
        text: link.textContent,
        href: link.getAttribute("href"),
      }))
    ).toEqual([
      { text: "New Track", href: "/project/4/track/new" },
      { text: "New Collection", href: "/project/4/collection/new" },
      { text: "New Session", href: "/project/4/session/new" },
      { text: "New Note", href: "/notes/new" },
    ]);

    rerender(<QuickCreateSheet projectId={4} canEdit={false} />);
    expect(screen.getAllByRole("link").map((link) => link.textContent)).toEqual(
      ["New Note"]
    );
  });
});
