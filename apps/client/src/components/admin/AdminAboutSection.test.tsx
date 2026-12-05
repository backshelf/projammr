import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, mock } from "bun:test";
import { AdminAboutSection } from "./AdminAboutSection";

const originalFetch = globalThis.fetch;

afterEach(() => {
  cleanup();
  globalThis.fetch = originalFetch;
});

describe("AdminAboutSection", () => {
  it("shows loading state immediately when updateCheck flips from false to true, then shows available release", async () => {
    let resolveFetch!: (res: Response) => void;
    globalThis.fetch = mock(
      () =>
        new Promise<Response>((resolve) => {
          resolveFetch = resolve;
        })
    ) as unknown as typeof fetch;

    const { rerender } = render(
      <AdminAboutSection version="1.0.0" updateCheck={false} />
    );

    expect(screen.queryByText(/Checking for updates/i)).toBeNull();
    expect(screen.queryByText(/Up to date/i)).toBeNull();

    rerender(<AdminAboutSection version="1.0.0" updateCheck={true} />);

    expect(screen.getByText("Checking for updates…")).toBeTruthy();

    await act(async () => {
      resolveFetch(
        new Response(JSON.stringify({ tag_name: "v2.0.0" }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        })
      );
      await Promise.resolve();
    });

    expect(screen.getByText("v2.0.0 available")).toBeTruthy();
  });
});
