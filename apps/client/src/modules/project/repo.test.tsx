import { cleanup, render, screen } from "@testing-library/react";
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
mock.module("@/components/repo/RepoPushSamples", () => ({
  RepoPushSamples: () => null,
}));
mock.module("@/lib/formatters", () => ({
  cachedFormatters: async () => defaultFormatters("UTC"),
}));
mock.module("@/lib/session", () => ({
  getCachedSession: async () => null,
  sessionUser: () => null,
}));

const cachedProject = mock();
const cachedRepo = mock();
mock.module("@/lib/server-data", () => ({
  cachedProject,
  cachedRepo,
}));

const { default: RepoPage } = await import("./repo");

const REPO: Repo = {
  id: 11,
  projectId: 7,
  name: "album-sessions",
  createdAt: "2026-06-01T00:00:00.000Z",
  updatedAt: "2026-06-05T00:00:00.000Z",
  createdBy: null,
  localPath: null,
  localPaths: [],
  lastPushAt: null,
  lastPushMachine: null,
  pushSamples: true,
  pushSamplesForced: false,
  storage: { setBytes: 0, sampleBytes: 0, sharedBytes: 0 },
  unstoredSamples: { count: 0, bytes: 0 },
  sets: [],
};

afterEach(cleanup);

beforeEach(() => {
  cachedProject.mockReset();
  cachedRepo.mockReset();
  cachedProject.mockResolvedValue({ id: 7, name: "Canopy", role: "editor" });
  cachedRepo.mockResolvedValue(REPO);
});

describe("RepoPage", () => {
  it("renders Project / Repositories / <repo name> breadcrumbs with a link back to /repos", async () => {
    const element = await RepoPage({ projectId: 7, repoId: 11 });
    render(<>{element}</>);

    const nav = screen.getByRole("navigation", { name: "breadcrumb" });
    const links = [...nav.querySelectorAll("a")];
    expect(
      links.map((el) => [el.textContent, el.getAttribute("href")])
    ).toEqual([
      ["CANOPY", "/project/7"],
      ["REPOSITORIES", "/project/7/repos"],
      ["ALBUM-SESSIONS", "/project/7/repo/11"],
    ]);
    expect(screen.queryByText(/not in dit/)).toBeNull();
  });

  it("names each set's track, and what a download leaves out", async () => {
    const set = {
      ditSetId: "a",
      sessionId: 5,
      sessionName: "Nightfall v2",
      trackId: 3,
      trackTitle: "Nightfall",
      localFilepath: null,
      relativePath: "",
      currentBranch: null,
      branches: [],
    };
    cachedRepo.mockResolvedValue({
      ...REPO,
      name: "Nightfall Project",
      unstoredSamples: { count: 1, bytes: 0 },
      sets: [set, { ...set, sessionId: 6, trackId: null, trackTitle: null }],
    });
    render(<>{await RepoPage({ projectId: 7, repoId: 11 })}</>);

    expect(
      screen.getByRole("heading", { level: 1, name: "Nightfall" })
    ).toBeTruthy();
    expect(
      screen.getByRole("link", { name: "Nightfall" }).getAttribute("href")
    ).toBe("/project/7/track/3");
    expect(screen.getByText("No track linked")).toBeTruthy();
    expect(
      screen.getByText(
        "Sets only: 1 sample is not stored here, so downloads and restores leave it out."
      )
    ).toBeTruthy();
  });
});
