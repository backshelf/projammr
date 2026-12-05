import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { defaultFormatters } from "@workspace/ui/lib/formatters";
import { afterEach, describe, expect, it, mock } from "bun:test";
import type { ComponentProps } from "react";

mock.module("server-only", () => ({}));
mock.module("@/components/navigation/AppLink", () => ({
  AppLink: ({ children, ...props }: ComponentProps<"a">) => (
    <a {...props}>{children}</a>
  ),
}));
const getProjectRepos = mock(async () => [
  {
    id: 11,
    name: "album-repo",
    lastPushAt: "2026-06-01T00:00:00.000Z",
    storage: { setBytes: 512, sampleBytes: 512, sharedBytes: 0 },
  },
]);
mock.module("@/actions/repos", () => ({
  getProjectRepos,
}));

const { ProjectRepos } = await import("./ProjectRepos");

afterEach(cleanup);

describe("ProjectRepos", () => {
  it("renders id='repos' on the section so #repos links scroll to it", async () => {
    const element = await ProjectRepos({
      projectId: 7,
      format: defaultFormatters("UTC"),
    });
    const { container } = render(<>{element}</>);
    const section = container.querySelector("section#repos");
    expect(section).not.toBeNull();
  });

  it("filters repositories by name and sorts by name or size", async () => {
    getProjectRepos.mockResolvedValueOnce([
      {
        id: 1,
        name: "zeta-sessions",
        lastPushAt: "2026-06-05T00:00:00.000Z",
        storage: { setBytes: 250, sampleBytes: 250, sharedBytes: 0 },
      },
      {
        id: 2,
        name: "alpha-bounces",
        lastPushAt: "2026-06-01T00:00:00.000Z",
        storage: { setBytes: 2500, sampleBytes: 2500, sharedBytes: 0 },
      },
    ]);

    const element = await ProjectRepos({
      projectId: 7,
      format: defaultFormatters("UTC"),
    });
    render(<>{element}</>);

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
