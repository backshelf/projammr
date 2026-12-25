import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import type { TrashItem } from "@workspace/api/api";
import { defaultFormatters } from "@workspace/ui/lib/formatters";
import { afterEach, beforeEach, describe, expect, it, mock } from "bun:test";
import type { ComponentProps } from "react";

mock.module("server-only", () => ({}));
mock.module("@/components/navigation/AppLink", () => ({
  AppLink: ({ children, ...props }: ComponentProps<"a">) => (
    <a {...props}>{children}</a>
  ),
}));
mock.module("@/lib/formatters", () => ({
  cachedFormatters: async () => defaultFormatters("UTC"),
}));
const refresh = mock();
mock.module("next/navigation", () => ({
  notFound: mock(),
  redirect: mock(),
  useRouter: () => ({ refresh }),
}));
const toast = { success: mock(), error: mock() };
mock.module("sonner", () => ({ toast }));

const POST = mock();
const DELETE = mock();
mock.module("@/lib/browser-api", () => ({ browserApi: { POST, DELETE } }));

const cachedProject = mock();
const cachedProjectTrash = mock();
mock.module("@/lib/server-data", () => ({ cachedProject, cachedProjectTrash }));

const { default: TrashPage } = await import("./trash");

const DAY = 86_400_000;
const item = (over: Partial<TrashItem>): TrashItem => ({
  kind: "track",
  id: 5,
  title: "Halogen",
  archived: false,
  trashedAt: new Date(Date.now() - 3 * DAY).toISOString(),
  expiresAt: new Date(Date.now() + 26.5 * DAY).toISOString(),
  trashedBy: { name: "Ana" } as TrashItem["trashedBy"],
  ...over,
});
const answer = (data: unknown) => ({ data, response: new Response() });
const show = async () => render(<>{await TrashPage({ projectId: 7 })}</>);
const press = (
  name: string,
  within_ = screen as Pick<typeof screen, "getByRole">
) =>
  act(async () => {
    fireEvent.click(within_.getByRole("button", { name }));
  });

afterEach(cleanup);
beforeEach(() => {
  for (const fn of [refresh, toast.success, toast.error, POST, DELETE]) {
    fn.mockReset();
  }
  cachedProjectTrash.mockReset();
  cachedProject.mockResolvedValue({ id: 7, name: "Canopy", role: "editor" });
  cachedProjectTrash.mockResolvedValue([
    item({}),
    item({ kind: "collection", title: "EP", archived: true, trashedBy: null }),
  ]);
});

describe("TrashPage", () => {
  it("lists what was deleted, by whom and when, and how long is left", async () => {
    await show();
    expect(
      screen.getByText("Track · Deleted 3 days ago by Ana · 27 days left")
    ).toBeTruthy();
    expect(
      screen.getByText(
        "Collection · Archived · Deleted 3 days ago · 27 days left"
      )
    ).toBeTruthy();
  });

  it("restores one item, telling a track from a collection of the same id, and says what did not come back", async () => {
    POST.mockResolvedValueOnce(
      answer({
        restored: [{ kind: "collection", id: 5 }],
        lost: { collections: 0, sessions: 1, lyrics: 1 },
      })
    );
    await show();
    await press("Restore EP");
    expect(POST.mock.lastCall![1]).toEqual({
      params: { path: { id: "7" } },
      body: { items: [{ kind: "collection", id: 5 }] },
    });
    expect(toast.success.mock.lastCall![0]).toBe(
      "Restored EP. Could not put back 1 session link, the lyrics: gone or changed since"
    );
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("deletes for good only once the full confirm is answered", async () => {
    DELETE.mockResolvedValueOnce(
      answer({ purged: [{ kind: "track", id: 5 }] })
    );
    await show();
    await press("Delete for good: Halogen");
    const dialog = await screen.findByRole("alertdialog", {
      name: "Delete Halogen for good?",
    });
    expect(within(dialog).getByText(/This cannot be undone/)).toBeTruthy();
    expect(DELETE).not.toHaveBeenCalled();

    await press("Delete for good", within(dialog));
    expect(DELETE.mock.lastCall![1].body).toEqual({
      items: [{ kind: "track", id: 5 }],
    });
    expect(toast.success.mock.lastCall![0]).toBe("Deleted Halogen for good");
  });

  it("says so when the item is already gone, when the read failed and when there is nothing", async () => {
    POST.mockResolvedValueOnce(
      answer({ restored: [], lost: { collections: 0, sessions: 0, lyrics: 0 } })
    );
    const first = await show();
    await press("Restore Halogen");
    expect(toast.error).toHaveBeenCalledWith(
      "Halogen can no longer be restored"
    );
    first.unmount();

    cachedProjectTrash.mockResolvedValueOnce({ error: "Down" });
    const failed = await show();
    expect(screen.getByRole("alert").textContent).toContain("Down");
    failed.unmount();

    cachedProjectTrash.mockResolvedValueOnce([]);
    await show();
    expect(screen.getByText("Nothing in the trash.")).toBeTruthy();
  });

  it("asks the server for nothing on a viewer's behalf", async () => {
    cachedProject.mockResolvedValue({ id: 7, name: "Canopy", role: "viewer" });
    await show();
    expect(screen.getByText(/Only people who can edit/)).toBeTruthy();
    expect(cachedProjectTrash).not.toHaveBeenCalled();
  });
});
