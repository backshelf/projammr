import { describe, expect, it, mock } from "bun:test";

const pathname = { value: "/" };
const shellProjectId = { value: null as number | null };

const paramsFromPath = (
  path: string
): { projectId?: string; route?: string[] } => {
  const match = path.match(/^\/project\/([^/]+)(?:\/(.*))?$/);
  if (!match) return {};
  const [, projectId, rest] = match;
  return { projectId, route: (rest ?? "").split("/").filter(Boolean) };
};

mock.module("next/navigation", () => ({
  usePathname: () => pathname.value,
  useParams: () => paramsFromPath(pathname.value),
}));

mock.module("@/components/layout/CurrentProjectProvider", () => ({
  useCurrentProjectId: () => shellProjectId.value,
}));

const react = await import("react");
mock.module("react", () => ({
  ...react,
  useMemo: <T>(factory: () => T) => factory(),
}));

const { useTabContext: tabContext } = await import("./use-tab-context");

const contextAt = (path: string, cookieId: number | null = null) => {
  pathname.value = path;
  shellProjectId.value = cookieId;
  return tabContext();
};

describe("useTabContext", () => {
  it("parses project routes ignoring the shell's project, and takes the shell's in the settings hub", () => {
    expect(contextAt("/project/7/collection/3", 99)).toEqual({
      projectId: 7,
      route: { kind: "collection", collectionId: 3 },
      pathname: "/project/7/collection/3",
    });
    expect(contextAt("/settings/project/12/labels", 12)).toEqual({
      projectId: 12,
      route: null,
      pathname: "/settings/project/12/labels",
    });
  });

  it("falls back to the currentProject cookie on /notes and personal /settings", () => {
    expect(contextAt("/notes/12", 7)).toEqual({
      projectId: 7,
      route: null,
      pathname: "/notes/12",
    });
    expect(contextAt("/settings/personal/editor", 7)).toEqual({
      projectId: 7,
      route: null,
      pathname: "/settings/personal/editor",
    });
    expect(contextAt("/notes", null)?.projectId).toBeNull();
  });

  it("returns null outside /project/:id, /notes, and /settings", () => {
    expect(contextAt("/profile", 7)).toBeNull();
    expect(contextAt("/", 7)).toBeNull();
    expect(contextAt("/project/new", 7)).toBeNull();
  });
});
