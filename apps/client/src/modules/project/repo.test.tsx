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
  });
});
