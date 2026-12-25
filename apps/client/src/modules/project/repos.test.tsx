import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import type { Repo } from "@workspace/api/api";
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

const cachedProject = mock();
const cachedProjectRepos = mock();
const cachedSessionSummaries = mock();
mock.module("@/lib/server-data", () => ({
  cachedProject,
  cachedProjectRepos,
  cachedSessionSummaries,
}));
const setProjectPushSamples = mock(async () => []);
mock.module("@/actions/repos", () => ({ setProjectPushSamples }));

const { default: ReposPage } = await import("./repos");

const makeRepo = (overrides: Partial<Repo> = {}): Repo => ({
  id: 1,
  projectId: 7,
  name: "album-sessions",
  createdAt: "2026-06-01T00:00:00.000Z",
  updatedAt: "2026-06-05T00:00:00.000Z",
  createdBy: null,
  localPath: null,
  localPaths: [],
  lastPushAt: "2026-06-05T00:00:00.000Z",
  lastPushMachine: null,
  pushSamples: true,
  pushSamplesForced: false,
  storage: { setBytes: 1024, sampleBytes: 2048, sharedBytes: 0 },
  unstoredSamples: { count: 0, bytes: 0 },
  sets: [],
  ...overrides,
});

const repoSet = (
  sessionId: number,
  trackTitle: string | null
): Repo["sets"][number] => ({
  ditSetId: `set-${sessionId}`,
  sessionId,
  sessionName: `Set ${sessionId}`,
  trackId: trackTitle ? 3 : null,
  trackTitle,
  localFilepath: null,
  relativePath: "",
  currentBranch: null,
  branches: [],
});

afterEach(cleanup);

beforeEach(() => {
  cachedProject.mockReset();
  cachedProjectRepos.mockReset();
  cachedSessionSummaries.mockReset();
  cachedSessionSummaries.mockResolvedValue([]);
  cachedProject.mockResolvedValue({ id: 7, name: "Canopy", role: "editor" });
});

describe("ReposPage", () => {
  it("renders summary lede, search, sort, and clickable repo rows when repositories exist", async () => {
    cachedProjectRepos.mockResolvedValue([
      makeRepo({
        id: 11,
        name: "zeta-sessions",
        lastPushAt: "2026-06-05T00:00:00.000Z",
        storage: { setBytes: 512, sampleBytes: 512, sharedBytes: 0 },
      }),
      makeRepo({
        id: 12,
        name: "alpha-bounces",
        lastPushAt: "2026-06-01T00:00:00.000Z",
        storage: { setBytes: 1536, sampleBytes: 2560, sharedBytes: 1024 },
      }),
    ]);

    const element = await ReposPage({ projectId: 7 });
    render(<>{element}</>);

    expect(
      screen.getByRole("heading", { level: 1, name: "Repositories" })
    ).toBeDefined();
    expect(
      screen.getByText(
        "2 repositories · Sets 2 KB · Samples 3 KB · 1 KB saved by sharing"
      )
    ).toBeDefined();

    const zetaLink = screen.getByRole("link", { name: /zeta-sessions/ });
    expect(zetaLink.getAttribute("href")).toBe("/project/7/repo/11");

    fireEvent.change(screen.getByLabelText("Search repositories"), {
      target: { value: "alpha" },
    });
    expect(screen.queryByRole("link", { name: /zeta-sessions/ })).toBeNull();
    expect(
      screen.getByRole("link", { name: /alpha-bounces/ }).getAttribute("href")
    ).toBe("/project/7/repo/12");
  });

  it("finds a repository by its track, and narrows to the unlinked ones", async () => {
    cachedProjectRepos.mockResolvedValue([
      makeRepo({
        id: 11,
        name: "Untitled 4 Project",
        sets: [repoSet(1, "Nightfall"), repoSet(2, "Nightfall")],
      }),
      makeRepo({ id: 12, name: "Coast Project", sets: [repoSet(3, null)] }),
    ]);
    render(<>{await ReposPage({ projectId: 7 })}</>);

    const rows = () =>
      screen
        .getAllByRole("link")
        .filter((el) => el.getAttribute("href")?.includes("/repo/"))
        .map((el) => el.textContent ?? "");
    expect(rows().find((row) => row.startsWith("Untitled 4N"))).toContain(
      "Nightfall · 2 sets"
    );
    expect(rows().find((row) => row.startsWith("CoastN"))).toContain(
      "No track linked · 1 set"
    );

    const search = screen.getByLabelText("Search repositories");
    fireEvent.change(search, { target: { value: "nightf" } });
    expect(rows()).toHaveLength(1);
    expect(rows()[0]).toContain("Untitled 4");

    fireEvent.change(search, { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: "Unlinked" }));
    expect(rows()).toHaveLength(1);
    expect(rows()[0]).toContain("Coast");
  });

  it("says which samples stay behind, and offers an editor to push them all", async () => {
    const setsOnly = makeRepo({
      pushSamples: false,
      storage: { setBytes: 1024, sampleBytes: 0, sharedBytes: 0 },
      unstoredSamples: { count: 12, bytes: 2048 },
      sets: [repoSet(1, "Nightfall")],
    });
    cachedProjectRepos.mockResolvedValue([setsOnly]);
    cachedSessionSummaries.mockResolvedValue([{ id: 1, daw: "ableton" }]);
    const { unmount } = render(<>{await ReposPage({ projectId: 7 })}</>);

    expect(
      screen.getByText(
        "Sets only: 12 samples are not stored here, so downloads and restores leave them out."
      )
    ).toBeTruthy();
    expect(screen.getByText("About 2 KB.")).toBeTruthy();
    expect(screen.queryByText(/not in dit/)).toBeNull();
    fireEvent.click(
      screen.getByRole("button", { name: "Push samples for all" })
    );
    await waitFor(() =>
      expect(setProjectPushSamples).toHaveBeenCalledWith(7, true)
    );
    unmount();

    cachedProject.mockResolvedValue({ id: 7, name: "Canopy", role: "viewer" });
    render(<>{await ReposPage({ projectId: 7 })}</>);
    expect(
      screen.queryByRole("button", { name: "Push samples for all" })
    ).toBeNull();
  });

  it("renders setup guidance and recovery links when the project has zero repositories", async () => {
    cachedProjectRepos.mockResolvedValue([]);
    cachedSessionSummaries.mockResolvedValue([
      { id: 1, daw: "ableton" },
      { id: 2, daw: "manual" },
    ]);

    const element = await ReposPage({ projectId: 7 });
    render(<>{element}</>);

    expect(
      screen.getByRole("heading", { level: 1, name: "Repositories" })
    ).toBeDefined();
    expect(screen.getByText("0 repositories synced from dit")).toBeDefined();
    expect(screen.getByText(/No repositories yet\./)).toBeDefined();

    const sessionsLink = screen.getByRole("link", {
      name: "1 DAW set is not in dit",
    });
    expect(sessionsLink.getAttribute("href")).toBe(
      "/project/7/session/all?inDit=false"
    );

    const devicesLink = screen.getByRole("link", { name: "Manage machines" });
    expect(devicesLink.getAttribute("href")).toBe("/settings/devices");
  });

  it("renders an inline error state when loading repositories fails", async () => {
    cachedProjectRepos.mockResolvedValue({
      error: "Failed to read the project's repositories",
      status: 500,
    });

    const element = await ReposPage({ projectId: 7 });
    render(<>{element}</>);

    expect(
      screen.getByRole("heading", { level: 1, name: "Repositories" })
    ).toBeDefined();
    const alert = screen.getByRole("alert");
    expect(alert.textContent).toBe("Failed to read the project's repositories");
  });
});
