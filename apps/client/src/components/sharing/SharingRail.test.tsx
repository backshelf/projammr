import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, mock } from "bun:test";
import type { ActionError, Sharelink } from "@workspace/api/api";

class RedirectError extends Error {
  constructor(readonly url: string) {
    super(`NEXT_REDIRECT ${url}`);
  }
}

const refresh = mock(() => {});
const navigation = await import("next/navigation");
mock.module("next/navigation", () => ({
  ...navigation,
  redirect: (url: string) => {
    throw new RedirectError(url);
  },
  useRouter: () => ({ refresh }),
}));

let sharelinksRes: Sharelink[] | ActionError = [];
mock.module("@/actions/sharelinks", () => ({
  listSharelinks: async () => sharelinksRes,
}));
mock.module("@/components/sharing/ShareLinkRows", () => ({
  ShareLinkRows: ({ links }: { links: Sharelink[] }) => (
    <div data-testid="share-link-rows">
      {links.length === 0 ? "No links yet" : `links:${links.length}`}
    </div>
  ),
}));

const { SharingRail } = await import("./SharingRail");

beforeEach(() => {
  sharelinksRes = [];
  refresh.mockClear();
});

afterEach(cleanup);

describe("SharingRail", () => {
  it("renders compact ReadErrorState with retry on ActionError instead of 'No links yet'", async () => {
    sharelinksRes = { error: "Server unavailable", status: 503 };

    render(
      await SharingRail({ entityType: "track", entityId: 7, projectId: 1 })
    );

    const alert = screen.getByRole("alert");
    expect(alert.getAttribute("data-variant")).toBe("compact");
    expect(alert.textContent).toContain("Couldn't load share links.");
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
    expect(screen.queryByText("No links yet")).toBeNull();
  });

  it("redirects to /auth/recover on 401", async () => {
    sharelinksRes = { error: "You are not signed in", status: 401 };

    let redirected: string | null = null;
    try {
      await SharingRail({ entityType: "track", entityId: 7, projectId: 1 });
    } catch (error) {
      if (error instanceof RedirectError) redirected = error.url;
      else throw error;
    }

    expect(redirected).toBe("/auth/recover");
  });

  it("preserves 'No links yet' when the server returns []", async () => {
    sharelinksRes = [];

    render(
      await SharingRail({ entityType: "track", entityId: 7, projectId: 1 })
    );

    expect(screen.getByText("No links yet")).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
  });
});
