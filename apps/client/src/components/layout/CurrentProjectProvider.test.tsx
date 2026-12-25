import {
  CurrentProjectProvider,
  useCurrentProjectId,
} from "@/components/layout/CurrentProjectProvider";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import {
  PathnameContext,
  PathParamsContext,
} from "next/dist/shared/lib/hooks-client-context.shared-runtime";

function Reader() {
  return <output>{useCurrentProjectId() ?? "none"}</output>;
}

/** What a page load renders; `shell` is the same object until the server renders the layout again. */
function at(path: string, shell: { id: number | null }) {
  const projectId = /^\/project\/(\d+)/.exec(path)?.[1];
  return (
    <PathnameContext value={path}>
      <PathParamsContext value={projectId ? { projectId, route: [] } : {}}>
        <CurrentProjectProvider shell={shell}>
          <Reader />
        </CurrentProjectProvider>
      </PathParamsContext>
    </PathnameContext>
  );
}

const shown = () => screen.getByRole("status").textContent;

/** The test DOM's page has no origin, so it stores no cookie; the writes are read instead. */
let written: string[] = [];
beforeEach(() => {
  written = [];
  Object.defineProperty(document, "cookie", {
    configurable: true,
    get: () => "",
    set: (value: string) => written.push(value),
  });
});
afterEach(() => {
  cleanup();
  Reflect.deleteProperty(document, "cookie");
});

describe("CurrentProjectProvider", () => {
  it("follows the route on a client navigation, and keeps the last project off the project tree", () => {
    const shell = { id: null };
    const { rerender } = render(at("/projects", shell));
    expect(shown()).toBe("none");

    rerender(at("/project/3", shell));
    expect(shown()).toBe("3");
    expect(written.at(-1)).toStartWith("currentProject=3;");

    rerender(at("/project/8/track/2", shell));
    expect(shown()).toBe("8");
    expect(written.at(-1)).toStartWith("currentProject=8;");

    rerender(at("/notes", shell));
    expect(shown()).toBe("8");

    rerender(at("/project/3", shell));
    expect(shown()).toBe("3");

    rerender(at("/settings/project/5/labels", shell));
    expect(shown()).toBe("5");
  });

  it("takes the server's answer once the layout renders again, so a project just left is dropped", () => {
    const { rerender } = render(at("/projects", { id: null }));
    rerender(at("/project/3", { id: 3 }));
    rerender(at("/projects", { id: null }));
    expect(shown()).toBe("none");
  });
});
