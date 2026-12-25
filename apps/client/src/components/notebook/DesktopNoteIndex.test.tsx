import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, mock } from "bun:test";
import { useSyncExternalStore, type ComponentProps } from "react";
import { renderToString } from "react-dom/server";

const replace = mock();
let mobile = false;

mock.module("next/navigation", () => ({
  useRouter: () => ({ replace }),
}));
let hydratingGuess: boolean | null = null;
mock.module("@workspace/ui/hooks/use-mobile", () => ({
  useIsMobile: () =>
    useSyncExternalStore(
      () => () => {},
      () => mobile,
      () => hydratingGuess ?? mobile
    ),
}));
mock.module("@/components/navigation/AppLink", () => ({
  AppLink: ({ children, ...props }: ComponentProps<"a">) => (
    <a {...props}>{children}</a>
  ),
}));

const { DesktopNoteIndex } = await import("./DesktopNoteIndex");

beforeEach(() => {
  mobile = false;
  hydratingGuess = null;
});

afterEach(() => {
  cleanup();
  replace.mockClear();
});

describe("DesktopNoteIndex", () => {
  it("auto-opens the latest note on desktop", () => {
    render(<DesktopNoteIndex latestNoteId={42} />);
    expect(replace).toHaveBeenCalledWith("/notes/42");
  });

  it("does not redirect on mobile so the note list stays visible", () => {
    mobile = true;
    render(<DesktopNoteIndex latestNoteId={42} />);
    expect(replace).not.toHaveBeenCalled();
  });

  it("keeps a phone on its list when the server took it for a desktop", async () => {
    // What the server rendered for a request it read as a desktop's.
    const html = renderToString(<DesktopNoteIndex latestNoteId={42} />);
    const container = document.createElement("div");
    container.innerHTML = html;
    document.body.appendChild(container);
    // `useIsMobile` answers the server's guess until hydration has finished.
    hydratingGuess = false;
    mobile = true;

    const view = render(<DesktopNoteIndex latestNoteId={42} />, {
      container,
      hydrate: true,
    });
    await act(async () => {});

    expect(replace).not.toHaveBeenCalled();
    view.unmount();
    container.remove();
  });

  it("renders a quick-compose empty prompt when there are no notes", () => {
    render(<DesktopNoteIndex latestNoteId={null} />);
    expect(replace).not.toHaveBeenCalled();
    expect(screen.getByText("Start a note")).toBeTruthy();
    const link = screen.getByRole("link", { name: "New note" });
    expect(link.getAttribute("href")).toBe("/notes/new");
  });
});
