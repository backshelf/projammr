import { act, render, screen } from "@testing-library/react";
import { stubGlobal } from "@workspace/test/globals";
import { afterEach, describe, expect, it } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import type { Repo } from "@workspace/api/api";

import "./test-support";

const { ReposTable, branchCount } = await import("./ReposTable");

const tip = {
  commitId: 1,
  message: "Bass",
  committedAt: "2026-06-01T10:00:00Z",
};

const MACHINE = {
  id: "machine-0001-abcdef",
  name: "studio-mac",
  userId: "u1",
  removed: false,
};

const repo = (id: number, overrides: Partial<Repo> = {}): Repo =>
  ({
    id,
    projectId: 1,
    name: `Folder ${id}`,
    lastPushAt: "2026-06-01T10:00:00.000Z",
    lastPushMachine: MACHINE,
    storage: { setBytes: 2048, sampleBytes: 1024, sharedBytes: 0 },
    sets: [
      {
        ditSetId: "a",
        sessionId: 10,
        sessionName: "One",
        branches: [
          { name: "main", tip },
          { name: "side", tip: null },
        ],
      },
      { ditSetId: "b", sessionId: 11, sessionName: "Two", branches: [] },
    ],
    ...overrides,
  }) as unknown as Repo;

type HappyWindow = { happyDOM: { setURL(url: string): void } };
const happyDOM = (window as unknown as HappyWindow).happyDOM;
const START_URL = window.location.href;

afterEach(() => happyDOM.setURL(START_URL));

async function renderRepos(repos: Repo[], viewerId: string | null = "u1") {
  happyDOM.setURL("http://localhost/project/1/track/3");
  const result = render(
    <ReposTable repos={repos} projectId={1} viewerId={viewerId} />
  );
  await act(async () => {});
  return result;
}

const rowOf = (name: string) =>
  screen.getByRole("link", { name }).closest("tr, [role=row]")!;

describe("ReposTable", () => {
  it("links repo names, totals sets+samples storage, counts branches, and offers no selection or delete", async () => {
    await renderRepos([repo(5)]);

    expect(
      screen.getByRole("link", { name: "Folder 5" }).getAttribute("href")
    ).toBe("/project/1/repo/5");
    const row = rowOf("Folder 5");
    expect(row.textContent).toContain("3 KB");
    expect(branchCount(repo(5))).toBe(2);
    expect(branchCount(repo(6, { sets: [] }))).toBe(0);
    expect(screen.queryByRole("checkbox")).toBeNull();
    expect(screen.queryByText(/delete/i)).toBeNull();
  });

  it("links the machine to Settings only when it belongs to the viewer", async () => {
    const own = await renderRepos([repo(5)], "u1");
    expect(
      screen.getByRole("link", { name: "studio-mac" }).getAttribute("href")
    ).toBe("/settings/devices#machine-machine-0001-abcdef");
    own.unmount();

    const other = await renderRepos(
      [repo(5, { lastPushMachine: { ...MACHINE, userId: "u2" } })],
      "u1"
    );
    expect(rowOf("Folder 5").textContent).toContain("studio-mac");
    expect(screen.queryByRole("link", { name: "studio-mac" })).toBeNull();
    other.unmount();

    await renderRepos([repo(5, { lastPushMachine: null })]);
    expect(screen.queryByText("studio-mac")).toBeNull();
    expect(rowOf("Folder 5").textContent).toContain("—");
  });

  it("renders a responsive mobile card list below md without a grid", async () => {
    stubGlobal("innerWidth", 375);
    stubGlobal("matchMedia", () => ({
      addEventListener: () => {},
      removeEventListener: () => {},
    }));

    const { container } = await renderRepos([repo(5)], "u1");

    expect(screen.queryByRole("grid")).toBeNull();
    expect(
      container.querySelector('[data-slot="repos-mobile-cards"]')
    ).not.toBeNull();
    expect(screen.getByRole("list", { name: "Repositories" })).toBeTruthy();
    expect(
      screen.getByRole("link", { name: "Folder 5" }).getAttribute("href")
    ).toBe("/project/1/repo/5");
    expect(
      screen.getByRole("link", { name: "Open Folder 5" }).getAttribute("href")
    ).toBe("/project/1/repo/5");
    expect(screen.getByText("2 sets")).toBeTruthy();
    expect(screen.getByText("2 branches")).toBeTruthy();
    expect(screen.getByText("3 KB")).toBeTruthy();
    expect(
      screen.getByRole("link", { name: "studio-mac" }).getAttribute("href")
    ).toBe("/settings/devices#machine-machine-0001-abcdef");
  });

  it("renders both desktop grid (hidden md:block) and mobile cards (md:hidden) in SSR HTML without duplicate ids", () => {
    const html = renderToStaticMarkup(
      <ReposTable repos={[repo(5)]} projectId={1} viewerId="u1" />
    );
    const doc = new DOMParser().parseFromString(html, "text/html");

    const desktopSlot = doc.querySelector(".hidden.md\\:block");
    expect(desktopSlot?.querySelector('[role="grid"]')).not.toBeNull();

    const mobileSlot = doc.querySelector(".md\\:hidden");
    expect(
      mobileSlot?.querySelector('[data-slot="repos-mobile-cards"]')
    ).not.toBeNull();

    const ids = Array.from(doc.querySelectorAll("[id]")).map((el) => el.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
});
