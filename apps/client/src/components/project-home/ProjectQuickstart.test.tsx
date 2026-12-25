import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, mock } from "bun:test";
import type { Machine } from "@workspace/api/api";
import type { ComponentProps } from "react";

mock.module("@/components/navigation/AppLink", () => ({
  AppLink: ({
    href,
    children,
    ...props
  }: ComponentProps<"a"> & { href: string }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

mock.module("@/components/audio-import/AudioImport", () => ({
  ImportAudioButton: ({ children }: ComponentProps<"button">) => (
    <button>{children}</button>
  ),
}));

let wanted = true;
const write = mock<(patch: Record<string, unknown>) => Promise<object>>(
  async () => ({})
);
mock.module("@/lib/settings/provider", () => ({
  useSetting: () => wanted,
  useUserSettingsWrite: () => write,
}));

const { ProjectQuickstart } = await import("./ProjectQuickstart");

const makeMachine = (over: Partial<Machine> = {}): Machine => ({
  id: "machine-1",
  name: "Studio Mac",
  platform: "macOS",
  appVersion: "0.10.0",
  lastSeenAt: "2026-09-14T10:00:00.000Z",
  online: true,
  openSessionId: null,
  repoIds: [],
  openSession: null,
  pushedRepos: [],
  neverHere: [],
  ...over,
});

const NOTHING = { hasAudio: false, hasSaves: false, hasCompany: false };

const show = (over: Partial<ComponentProps<typeof ProjectQuickstart>> = {}) =>
  render(
    <ProjectQuickstart
      projectId={5}
      canEdit
      canInvite
      empty
      setup={NOTHING}
      machines={[]}
      {...over}
    />
  );

afterEach(() => {
  cleanup();
  wanted = true;
  write.mockClear();
});

describe("ProjectQuickstart", () => {
  it("offers an editor audio, dit and inviting people, each with its way in", () => {
    show();

    expect(screen.getByRole("heading", { name: "GET STARTED" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Upload audio" })).toBeTruthy();
    expect(
      screen.getByRole("link", { name: "Connect dit" }).getAttribute("href")
    ).toBe("/device");
    expect(
      screen.getByRole("link", { name: "Invite" }).getAttribute("href")
    ).toBe("/settings/project/5/members");
  });

  it("keeps the steps left and ticks the ones done", () => {
    show({ empty: false, setup: { ...NOTHING, hasAudio: true } });

    expect(screen.getByText("Audio uploaded").textContent).toBe(
      "Done: Audio uploaded"
    );
    expect(screen.queryByRole("button", { name: "Upload audio" })).toBeNull();
    expect(screen.getByRole("link", { name: "Connect dit" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Invite" })).toBeTruthy();
  });

  it("does not call a project connected because the account has a machine", () => {
    show({
      machines: [
        makeMachine({ id: "m-offline", name: "Tour Laptop", online: false }),
        makeMachine({ id: "m-online", name: "Studio Mac", online: true }),
      ],
    });

    expect(
      screen.getByRole("heading", { name: "Track this project's Ableton sets" })
    ).toBeTruthy();
    expect(
      screen.getByText(/dit is on Studio Mac, but nothing in this project/)
    ).toBeTruthy();
    expect(screen.queryByText(/dit connected/)).toBeNull();
    expect(screen.queryByRole("link", { name: "Connect dit" })).toBeNull();
  });

  it("leaves inviting out for a role that may not", () => {
    show({ canInvite: false });

    expect(screen.queryByRole("link", { name: "Invite" })).toBeNull();
  });

  it("can be hidden once the project has work in it, and not before", () => {
    const { unmount } = show();
    expect(screen.queryByRole("button", { name: /^Hide/ })).toBeNull();
    unmount();

    show({ empty: false });
    fireEvent.click(screen.getByRole("button", { name: /^Hide/ }));
    expect(write).toHaveBeenCalledWith({ "pages.getStarted": false });
  });

  it("stays away once hidden, except on an empty project", () => {
    wanted = false;
    const { container, unmount } = show({ empty: false });
    expect(container.innerHTML).toBe("");
    unmount();

    show({ empty: true });
    expect(screen.getByRole("heading", { name: "GET STARTED" })).toBeTruthy();
  });

  it("renders plain read-only empty copy with no edit actions for viewers", () => {
    show({ canEdit: false, canInvite: false });

    expect(
      screen.getByText("No tracks or sessions in this project yet")
    ).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "GET STARTED" })).toBeNull();
    expect(screen.queryAllByRole("link")).toHaveLength(0);
    expect(screen.queryAllByRole("button")).toHaveLength(0);
  });
});
