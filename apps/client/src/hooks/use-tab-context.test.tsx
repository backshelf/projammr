import { cleanup, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, mock } from "bun:test";
import type { ReactNode } from "react";

let currentPathname = "/projects";
let currentRoute: { projectId: number; route: { kind: "project" } } | null =
  null;

mock.module("next/navigation", () => ({
  usePathname: () => currentPathname,
}));
mock.module("@/hooks/use-current-route", () => ({
  useCurrentRoute: () => currentRoute,
}));

const { CurrentProjectProvider } =
  await import("@/components/layout/CurrentProjectProvider");
const { useTabContext } = await import("./use-tab-context");

const SHELL = { id: 9 };

afterEach(() => {
  cleanup();
  currentPathname = "/projects";
  currentRoute = null;
});

function wrapper({ children }: { children: ReactNode }) {
  return (
    <CurrentProjectProvider shell={SHELL}>{children}</CurrentProjectProvider>
  );
}

describe("useTabContext", () => {
  it("keeps TabBar visible on /projects using the currentProject cookie", () => {
    currentPathname = "/projects";
    const { result } = renderHook(() => useTabContext(), { wrapper });
    expect(result.current).toEqual({
      projectId: 9,
      route: null,
      pathname: "/projects",
    });
  });

  it("returns null on standalone routes like /profile and /project/new", () => {
    currentPathname = "/profile";
    const profile = renderHook(() => useTabContext(), { wrapper });
    expect(profile.result.current).toBeNull();
    profile.unmount();

    currentPathname = "/project/new";
    const newProj = renderHook(() => useTabContext(), { wrapper });
    expect(newProj.result.current).toBeNull();
  });
});
