import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it, mock } from "bun:test";

let offline = false;
mock.module("next/offline", () => ({
  useOffline: () => offline,
}));

const { OfflineBanner } = await import("./OfflineBanner");

afterEach(() => {
  cleanup();
  offline = false;
  document.body.removeAttribute("data-offline");
});

describe("OfflineBanner", () => {
  it("flags body[data-offline] and includes top safe-area padding when offline", () => {
    offline = false;
    const view = render(<OfflineBanner />);
    expect(document.body.hasAttribute("data-offline")).toBe(false);
    expect(view.container.firstChild).toBeNull();

    offline = true;
    view.rerender(<OfflineBanner />);
    expect(document.body.hasAttribute("data-offline")).toBe(true);
    const status = view.getByRole("status");
    expect(status.className).toContain(
      "pt-[calc(0.5rem+env(safe-area-inset-top))]"
    );

    view.unmount();
    expect(document.body.hasAttribute("data-offline")).toBe(false);
  });
});
