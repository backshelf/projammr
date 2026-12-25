import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, describe, expect, it, mock } from "bun:test";
import type { ManagedSharelink } from "@workspace/api/api";

const updateSharelink = mock(async () => ({}));
const deleteSharelink = mock(async () => ({ deleted: true }));
const convertSharelink = mock(async () => ({}));
const toastSuccess = mock();
mock.module("@/actions/sharelinks", () => ({
  updateSharelink,
  deleteSharelink,
  convertSharelink,
  createSharelink: mock(),
  getShareOptions: mock(async () => ({ by: "", tracks: [] })),
  updateSharelinkTracks: mock(),
}));
mock.module("sonner", () => ({
  toast: { success: toastSuccess, error: mock() },
}));

const { ShareLinkRows } = await import("./ShareLinkRows");
const { ProjectShareLinks } = await import("./ProjectShareLinks");
const { CopyTextProvider } =
  await import("@/components/copy-text/CopyTextProvider");
const { SettingsProvider } = await import("@/lib/settings/provider");
const { effectiveSettings } = await import("@/lib/settings/effective");

const link = (over: Partial<ManagedSharelink> = {}): ManagedSharelink =>
  ({
    token: "tok",
    entityType: "track",
    entityId: 1,
    entityTitle: "Kindling",
    title: "Kindling",
    description: null,
    label: null,
    shareType: "connected",
    expiresAt: "9999-12-31T23:59:59.000Z",
    createdAt: "2026-12-01T12:00:00.000Z",
    createdByName: "Olive",
    enabled: true,
    hasPassword: false,
    showTeamComments: false,
    isCommentsPrivate: false,
    isDownloadsEnabled: false,
    openCount: 0,
    lastOpenedAt: null,
    commentCount: 0,
    tracks: [],
    ...over,
  }) as ManagedSharelink;

const mount = (children: React.ReactNode) =>
  render(
    <SettingsProvider initial={effectiveSettings({}, "v1")}>
      <CopyTextProvider>{children}</CopyTextProvider>
    </SettingsProvider>
  );

const rail = (...links: ManagedSharelink[]) =>
  mount(
    <ShareLinkRows
      entityType="track"
      entityId={1}
      projectId={9}
      links={links}
    />
  );

const choose = async (item: string) => {
  await act(async () => {
    fireEvent.click(
      screen.getByRole("button", { name: /^Share link actions/ })
    );
  });
  await act(async () => {
    fireEvent.click(await screen.findByRole("menuitem", { name: item }));
  });
};

afterEach(() => {
  cleanup();
  updateSharelink.mockClear();
  deleteSharelink.mockClear();
  toastSuccess.mockClear();
});

describe("a share link's row", () => {
  it("is named by what its team called it, else by its own title or note", () => {
    rail(
      link({ token: "a", label: "For Mia", description: "Mind the bridge" }),
      link({ token: "b", title: "People snap", shareType: "snapshot" }),
      link({ token: "c", description: "Mind the bridge" }),
      link({ token: "d" })
    );
    for (const name of [
      "For Mia",
      "People snap",
      "Mind the bridge",
      "Current version",
    ]) {
      expect(
        screen.getByRole("button", { name: `Copy share link: ${name}` })
      ).toBeTruthy();
    }
  });

  it("says what guests see, who made it and whether anyone came", () => {
    rail(
      link({
        hasPassword: true,
        isDownloadsEnabled: true,
        commentCount: 2,
        openCount: 3,
        lastOpenedAt: new Date(Date.now() - 2 * 86_400_000).toISOString(),
      })
    );
    expect(
      screen.getByText(
        "Team comments hidden · Downloads on · Password · 2 guest comments"
      )
    ).toBeTruthy();
    expect(screen.getByText(/^Opened 3 times, last /)).toBeTruthy();
    expect(screen.getByText(/^Made .* by Olive$/)).toBeTruthy();
  });

  it("turns off without a warning, since it can be turned back on", async () => {
    rail(link());
    await choose("Turn off");
    expect(updateSharelink).toHaveBeenCalledWith("tok", { enabled: false });
    const [, options] = toastSuccess.mock.calls[0] as [
      string,
      { action: { label: string; onClick: () => void } },
    ];
    expect(options.action.label).toBe("Turn back on");
    await act(async () => options.action.onClick());
    expect(updateSharelink).toHaveBeenLastCalledWith("tok", { enabled: true });
  });

  it("shows one that is off as off, and asks before deleting it", async () => {
    rail(link({ enabled: false, label: "Old" }));
    expect(screen.getByText("Current version · Turned off")).toBeTruthy();
    await choose("Delete");
    expect(deleteSharelink).not.toHaveBeenCalled();
    expect(screen.getByText(/can't be restored/)).toBeTruthy();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Delete link" }));
    });
    expect(deleteSharelink).toHaveBeenCalledWith("tok");
  });

  it("says a track is also shared through its collection", () => {
    rail(
      link({
        token: "c",
        entityType: "collection",
        entityId: 4,
        entityTitle: "People EP",
      })
    );
    expect(screen.getByText("No links of its own")).toBeTruthy();
    expect(
      screen.getByRole("link", { name: "People EP" }).getAttribute("href")
    ).toBe("/project/9/collection/4");
  });
});

describe("a project's share links", () => {
  it("lists what works apart from what does not, each naming what it shares", () => {
    mount(
      <ProjectShareLinks
        projectId={9}
        links={[
          link({ token: "a", label: "Live" }),
          link({ token: "b", label: "Off", enabled: false }),
          link({
            token: "c",
            label: "Late",
            expiresAt: "2020-01-01T00:00:00.000Z",
          }),
        ]}
      />
    );
    const headings = screen
      .getAllByRole("heading")
      .map((heading) => heading.textContent);
    expect(headings).toEqual(["WORKING, 1", "TURNED OFF OR EXPIRED, 2"]);
    expect(screen.getAllByRole("link", { name: "Kindling" })).toHaveLength(3);
  });
});
