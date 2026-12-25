import { cleanup, render, screen } from "@testing-library/react";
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

const { isProjectEmpty, ProjectQuickstart } =
  await import("./ProjectQuickstart");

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

afterEach(() => {
  cleanup();
});

describe("ProjectQuickstart", () => {
  it("renders Connect dit, Upload first audio version, and Invite collaborators for an editor with no paired machines", () => {
    render(<ProjectQuickstart projectId={5} canEdit={true} machines={[]} />);

    expect(screen.getByRole("heading", { name: "GET STARTED" })).toBeTruthy();

    const connectLink = screen.getByRole("link", { name: "Connect dit" });
    expect(connectLink.getAttribute("href")).toBe("/device");

    expect(screen.getByRole("button", { name: "Upload audio" })).toBeTruthy();

    const membersLink = screen.getByRole("link", { name: "Manage members" });
    expect(membersLink.getAttribute("href")).toBe(
      "/settings/project/5/members"
    );
  });

  it("shows the paired machine status linking to /settings/devices when a machine is paired", () => {
    render(
      <ProjectQuickstart
        projectId={5}
        canEdit={true}
        machines={[
          makeMachine({ id: "m-offline", name: "Tour Laptop", online: false }),
          makeMachine({ id: "m-online", name: "Studio Mac", online: true }),
        ]}
      />
    );

    expect(
      screen.getByRole("heading", {
        name: "dit connected · Studio Mac (+1 more)",
      })
    ).toBeTruthy();
    expect(
      screen.getByText(
        /Watch an Ableton Live folder in dit on Studio Mac so saves and diffs appear automatically\./
      )
    ).toBeTruthy();

    const devicesLink = screen.getByRole("link", { name: "Manage devices" });
    expect(devicesLink.getAttribute("href")).toBe("/settings/devices");
    expect(screen.queryByRole("link", { name: "Connect dit" })).toBeNull();
  });

  it("renders plain read-only empty copy with no edit actions for viewers", () => {
    render(<ProjectQuickstart projectId={5} canEdit={false} machines={[]} />);

    expect(
      screen.getByText("No tracks or sessions in this project yet")
    ).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "GET STARTED" })).toBeNull();
    expect(screen.queryAllByRole("link")).toHaveLength(0);
    expect(screen.queryAllByRole("button")).toHaveLength(0);
  });
});

describe("isProjectEmpty", () => {
  const emptyCounts = {
    collections: [],
    counts: {
      activeTracks: 0,
      archivedTracks: 0,
      archivedCollections: 0,
      activeSessions: 0,
    },
  };

  it("returns true when collections, live tracks, archived tracks, and sessions are all zero", () => {
    expect(isProjectEmpty(emptyCounts)).toBe(true);
  });

  it("returns false as soon as a collection, track, archived track, or session exists", () => {
    expect(isProjectEmpty({ ...emptyCounts, collections: [{ id: 1 }] })).toBe(
      false
    );
    expect(
      isProjectEmpty({
        ...emptyCounts,
        counts: { ...emptyCounts.counts, activeTracks: 1 },
      })
    ).toBe(false);
    expect(
      isProjectEmpty({
        ...emptyCounts,
        counts: { ...emptyCounts.counts, archivedTracks: 1 },
      })
    ).toBe(false);
    expect(
      isProjectEmpty({
        ...emptyCounts,
        counts: { ...emptyCounts.counts, activeSessions: 1 },
      })
    ).toBe(false);
  });

  it("returns false when any count query returns an ActionError", () => {
    const err = { error: "Failed to fetch" };
    expect(isProjectEmpty({ ...emptyCounts, collections: err })).toBe(false);
    expect(isProjectEmpty({ ...emptyCounts, counts: err })).toBe(false);
  });
});
