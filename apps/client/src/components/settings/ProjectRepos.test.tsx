import { cleanup, render } from "@testing-library/react";
import { defaultFormatters } from "@workspace/ui/lib/formatters";
import { afterEach, describe, expect, it, mock } from "bun:test";
import type { ComponentProps } from "react";

mock.module("server-only", () => ({}));
mock.module("@/components/navigation/AppLink", () => ({
  AppLink: ({ children, ...props }: ComponentProps<"a">) => (
    <a {...props}>{children}</a>
  ),
}));
mock.module("@/actions/repos", () => ({
  getProjectRepos: mock(async () => [
    {
      id: 11,
      name: "album-repo",
      lastPushAt: "2026-06-01T00:00:00.000Z",
      storage: { totalBytes: 1024, sampleBytes: 512, saveBytes: 512 },
    },
  ]),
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
});
