import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { projectRepoItems } from "@/lib/repo-copy";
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

const { ProjectReposList } = await import("./ProjectReposList");

afterEach(cleanup);

describe("ProjectReposList", () => {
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
      <ProjectReposList
        projectId={7}
        repos={projectRepoItems(repos, defaultFormatters("UTC"))}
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
