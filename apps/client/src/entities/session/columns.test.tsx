import { cleanup, render, screen } from "@testing-library/react";
import type { ListSession, Machine } from "@workspace/api/api";
import { afterEach, describe, expect, it, mock } from "bun:test";

mock.module("server-only", () => ({}));
const { ProjectProvider } = await import("@/hooks/use-project-role");
const { sessionColumns, sessionFolder } = await import("./columns");
const { trackColumns } = await import("../track/columns");

afterEach(cleanup);

const machines = [
  { id: "m1", name: "studio", online: true, repoIds: [3], pushedRepos: [] },
] as unknown as Machine[];

const renderOpenCell = (repoId: number | null) => {
  const column = sessionColumns(1, [], undefined, machines).find(
    (c) => c.id === "actions"
  );
  const cell = column?.cell as (info: unknown) => React.ReactNode;
  render(<>{cell({ row: { original: { id: 9, repoId } as ListSession } })}</>);
  return screen.getByRole("button", {
    name: "Open in DAW",
  }) as HTMLButtonElement;
};

describe("session table columns", () => {
  it("enables Open in DAW only for rows whose repo a machine tracks", () => {
    expect(renderOpenCell(3).getAttribute("aria-haspopup")).toBeNull();
    cleanup();
    expect(renderOpenCell(4).getAttribute("aria-haspopup")).toBe("dialog");
    cleanup();
    expect(renderOpenCell(null).getAttribute("aria-haspopup")).toBe("dialog");
  });

  it("hides the link to a track from viewers and shows it for editors", () => {
    const column = sessionColumns(1, [], undefined, machines).find(
      (c) => c.id === "track"
    );
    const cell = column?.cell as (info: unknown) => React.ReactNode;
    const cellEl = cell({
      row: {
        original: {
          id: 9,
          name: "Dusk 3",
          track: null,
        } as unknown as ListSession,
      },
    });

    render(
      <ProjectProvider project={{ id: 1, name: "P", role: "viewer" }}>
        {cellEl}
      </ProjectProvider>
    );
    expect(
      screen.queryByRole("button", { name: "Link Dusk 3 to a track" })
    ).toBeNull();

    cleanup();
    render(
      <ProjectProvider project={{ id: 1, name: "P", role: "editor" }}>
        {cellEl}
      </ProjectProvider>
    );
    expect(
      screen.getByRole("button", { name: "Link Dusk 3 to a track" })
    ).toBeTruthy();
  });

  it("tells sets apart by the folder they sit in, or by the repo holding them", () => {
    const row = (
      localFilepath: string | null,
      repoName: string | null = null
    ) => sessionFolder({ localFilepath, repoName });
    expect(row("D:\\Music\\Halogen Project\\Halogen 2.als")?.text).toBe(
      "Halogen Project"
    );
    expect(row("/music/halogen/halogen.als", "studio")?.text).toBe("halogen");
    expect(row(null, "studio")?.text).toBe("studio");
    expect(row("halogen.als")).toBeNull();
  });

  it("allocates enough default width for DAW, priority, and numeric headers across session and track tables", () => {
    const sessions = sessionColumns(1, [], undefined, machines);
    const sessionSize = (id: string) =>
      sessions.find((c) => c.id === id)?.size ?? 0;
    expect(sessionSize("daw")).toBeGreaterThanOrEqual(124);
    expect(sessionSize("priority")).toBeGreaterThanOrEqual(116);
    expect(sessionSize("tempo")).toBeGreaterThanOrEqual(90);
    expect(sessionSize("tracks")).toBeGreaterThanOrEqual(108);
    expect(sessionSize("scenes")).toBeGreaterThanOrEqual(108);
    expect(sessionSize("inDit")).toBeGreaterThanOrEqual(108);
    expect(sessionSize("saveCount")).toBeGreaterThanOrEqual(100);

    const tracks = trackColumns(
      1,
      [],
      undefined,
      () => {},
      () => {}
    );
    const trackSize = (id: string) =>
      tracks.find((c) => c.id === id)?.size ?? 0;
    expect(trackSize("priority")).toBeGreaterThanOrEqual(116);
    expect(trackSize("bpm")).toBeGreaterThanOrEqual(90);
    expect(trackSize("lufs")).toBeGreaterThanOrEqual(96);
    expect(trackSize("saveCount")).toBeGreaterThanOrEqual(100);
  });
});
