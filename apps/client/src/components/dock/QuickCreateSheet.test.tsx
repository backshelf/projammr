import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, mock } from "bun:test";
import type { ReactNode } from "react";

mock.module("@/components/dock/BottomSheet", () => ({
  BottomSheet: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  SHEET_ROW: "",
  SheetCancelRow: () => null,
}));
mock.module("@workspace/ui/components/sheet", () => ({
  SheetClose: ({
    children,
    asChild,
    onClick,
  }: {
    children: ReactNode;
    asChild?: boolean;
    onClick?: () => void;
  }) => (asChild ? children : <button onClick={onClick}>{children}</button>),
}));
mock.module("next/navigation", () => ({
  useParams: () => ({ projectId: "4", route: ["track", "12"] }),
}));

const openPicker = mock();
const importProps = mock();
let imports: { openPicker: () => void } | null = null;
mock.module("@/components/audio-import/AudioImport", () => ({
  AudioImportProvider: ({
    children,
    ...props
  }: {
    children: ReactNode;
    projectId: number;
  }) => {
    importProps(props);
    imports = { openPicker };
    return children;
  },
}));
mock.module("@/components/audio-import/audio-import-context", () => ({
  useAudioImport: () => imports,
}));
mock.module("@/components/navigation/AppLink", () => ({
  AppLink: ({ href, ...props }: React.ComponentProps<"a">) => (
    <a href={href} {...props} />
  ),
}));

const { QuickCreateSheet } = await import("./QuickCreateSheet");

afterEach(cleanup);

describe("QuickCreateSheet", () => {
  it("uploads audio from the sheet, offering it to the track whose page is open", () => {
    render(<QuickCreateSheet projectId={4} canEdit />);

    fireEvent.click(screen.getByRole("button", { name: "Upload Audio" }));
    expect(openPicker).toHaveBeenCalledTimes(1);
    expect(importProps.mock.calls.at(-1)?.[0]).toMatchObject({
      projectId: 4,
      trackId: 12,
      pageDrop: false,
    });
  });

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
