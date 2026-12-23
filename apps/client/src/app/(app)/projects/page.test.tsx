import { describe, expect, it, mock } from "bun:test";
import type { ReactElement } from "react";

mock.module("server-only", () => ({}));
const realServerData = await import("@/lib/server-data");
mock.module("@/lib/server-data", () => ({
  ...realServerData,
  cachedMyProjects: mock(async () => []),
}));

const { default: ProjectsPage } = await import("./page");

describe("Projects page empty state", () => {
  it("applies dock and safe-area bottom clearance so the create action clears the phone dock", async () => {
    const tree = (await ProjectsPage()) as ReactElement<{
      children: [ReactElement, ReactElement<{ className?: string }>];
    }>;

    const emptyShellClassName = tree.props.children[1]?.props?.className ?? "";
    expect(emptyShellClassName).toContain("var(--dock,0px)");
    expect(emptyShellClassName).toContain("env(safe-area-inset-bottom)");
    expect(emptyShellClassName).toContain("var(--keyboard,0px)");
  });
});
