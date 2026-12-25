import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { Repo } from "@workspace/api/api";
import { defaultFormatters } from "@workspace/ui/lib/formatters";
import { afterEach, describe, expect, it, mock } from "bun:test";
import type { ComponentProps } from "react";

mock.module("server-only", () => ({}));
mock.module("@/components/navigation/AppLink", () => ({
  AppLink: ({ children, ...props }: ComponentProps<"a">) => (
    <a {...props}>{children}</a>
  ),
}));

const { ProjectRepos } = await import("./ProjectRepos");

const SAMPLE_REPO: Repo = {
  id: 11,
  name: "album-repo",
  lastPushAt: "2026-06-01T00:00:00.000Z",
  storage: { setBytes: 512, sampleBytes: 512, sharedBytes: 0 },
  unstoredSamples: { count: 0, bytes: 0 },
  sets: [] as Repo["sets"],
} as Repo;

afterEach(cleanup);

describe("ProjectRepos", () => {
  it("renders id='repos' on the section so #repos links scroll to it", () => {
    const { container } = render(
      <ProjectRepos
        projectId={7}
        repos={[SAMPLE_REPO]}
        format={defaultFormatters("UTC")}
      />
    );
    const section = container.querySelector("section#repos");
    expect(section).not.toBeNull();
  });

  it("renders nothing when the project has no repositories or the read failed", () => {
    const empty = render(
      <ProjectRepos
        projectId={7}
        repos={[]}
        format={defaultFormatters("UTC")}
      />
    );
    expect(empty.container.querySelector("section#repos")).toBeNull();
    cleanup();

    const failed = render(
      <ProjectRepos
        projectId={7}
        repos={{ error: "Failed to read repositories", status: 500 }}
        format={defaultFormatters("UTC")}
      />
    );
    expect(failed.container.querySelector("section#repos")).toBeNull();
  });

  it("filters repositories by name and sorts by name or size", () => {
    const repos = [
      {
        id: 1,
        name: "zeta-sessions",
        lastPushAt: "2026-06-05T00:00:00.000Z",
        storage: { setBytes: 250, sampleBytes: 250, sharedBytes: 0 },
        unstoredSamples: { count: 0, bytes: 0 },
        sets: [] as Repo["sets"],
      },
      {
        id: 2,
        name: "alpha-bounces",
        lastPushAt: "2026-06-01T00:00:00.000Z",
        storage: { setBytes: 2500, sampleBytes: 2500, sharedBytes: 0 },
        unstoredSamples: { count: 0, bytes: 0 },
        sets: [] as Repo["sets"],
      },
    ] as Repo[];

    render(
      <ProjectRepos
        projectId={7}
        repos={repos}
        format={defaultFormatters("UTC")}
      />
    );

    const links = () =>
      screen.getAllByRole("link").map((el) => el.textContent ?? "");
    expect(links()[0]).toContain("zeta-sessions");

    fireEvent.change(screen.getByLabelText("Sort repositories"), {
      target: { value: "name" },
    });
    expect(links()[0]).toContain("alpha-bounces");

    fireEvent.change(screen.getByLabelText("Search repositories"), {
      target: { value: "zeta" },
    });
    expect(links()).toHaveLength(1);
    expect(links()[0]).toContain("zeta-sessions");
  });
});
