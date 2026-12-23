import { cleanup, fireEvent, render, screen } from "@testing-library/react";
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
mock.module("@/lib/server-data", () => ({
  cachedProject,
  cachedProjectRepos,
}));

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
  sets: [],
  ...overrides,
});

afterEach(cleanup);

beforeEach(() => {
  cachedProject.mockReset();
  cachedProjectRepos.mockReset();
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

  it("renders setup guidance and recovery links when the project has zero repositories", async () => {
    cachedProjectRepos.mockResolvedValue([]);

    const element = await ReposPage({ projectId: 7 });
    render(<>{element}</>);

    expect(
      screen.getByRole("heading", { level: 1, name: "Repositories" })
    ).toBeDefined();
    expect(screen.getByText("0 repositories synced from dit")).toBeDefined();
    expect(screen.getByText(/No repositories yet\./)).toBeDefined();

    const sessionsLink = screen.getByRole("link", {
      name: "Sessions not in dit",
    });
    expect(sessionsLink.getAttribute("href")).toBe(
      "/project/7/session/all?inDit=false"
    );

    const devicesLink = screen.getByRole("link", { name: "Manage devices" });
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
