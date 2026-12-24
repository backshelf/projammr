import { afterEach, describe, expect, test } from "bun:test";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";

import type { RepoRow } from "../ipc";
import { argsOf, base, mockApp, renderScreen, teardown } from "../test-support";
import { Repos } from "./repos";

afterEach(teardown);

function repo(name: string, changes: Partial<RepoRow> = {}): RepoRow {
  return {
    path: `/Music/${name}`,
    name,
    unreachable: null,
    busy: false,
    lastCommit: null,
    lastActiveAt: null,
    webPath: null,
    pausedConflict: null,
    ...changes,
  };
}

const NOW = Date.now();
const [science, other] = base.repos;
const titles = (): string[] =>
  screen
    .getAllByRole("listitem")
    .map((item) => item.querySelector("[id]")?.textContent ?? "");

describe("Repos", () => {
  test("empty state hides filter, opens backfill window on Bring in projects…, and surfaces errors", async () => {
    const calls = mockApp(base, (command) => {
      if (command === "open_backfill" && calls.length > 1) throw "No window.";
    });
    renderScreen(<Repos repos={[]} />);

    expect(screen.queryByLabelText("Filter repos")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Bring in projects…" }));
    await waitFor(() => expect(argsOf(calls, "open_backfill")).toHaveLength(1));

    fireEvent.click(screen.getByRole("button", { name: "Bring in projects…" }));
    expect(await screen.findByText("No window.")).toBeTruthy();
  });

  test("sorts by recent activity, filters by query, and formats commit status", () => {
    mockApp(base);
    renderScreen(
      <Repos
        repos={[
          repo("quiet"),
          repo("last week", {
            lastActiveAt: NOW - 7 * 86_400_000,
            lastCommit: { message: "added strings", at: NOW - 3 * 3_600_000 },
          }),
          repo("today", { lastActiveAt: NOW }),
        ]}
      />
    );

    expect(titles()).toEqual(["today", "last week", "quiet"]);
    expect(screen.getAllByRole("listitem")[0]?.textContent).toContain(
      "No commits yet"
    );
    expect(screen.getAllByRole("listitem")[1]?.textContent).toMatch(
      /added strings · .*3/
    );

    const filter = screen.getByLabelText("Filter repos");
    fireEvent.change(filter, { target: { value: "week" } });
    expect(titles()).toEqual(["last week"]);

    fireEvent.change(filter, { target: { value: "nothing like it" } });
    expect(screen.queryAllByRole("listitem")).toHaveLength(0);
    expect(screen.getByText("No repo matches “nothing like it”.")).toBeTruthy();
  });

  test("shows unreachable/busy warnings and opens web links from a sibling button", async () => {
    const calls = mockApp(base);
    renderScreen(<Repos repos={[science!, other!]} />, "repos");

    expect(screen.getByRole("button", { name: "Back" })).toBeTruthy();
    const rows = screen.getAllByRole("listitem");
    const open = within(rows[0]!).getByRole("button", {
      name: "Open on the web",
    });
    expect(open.parentElement).toBe(rows[0]!);
    expect(open.parentElement?.closest("a, button, [role=button]")).toBeNull();
    fireEvent.click(open);
    await waitFor(() =>
      expect(argsOf(calls, "open_web")).toEqual([{ path: "/session/812" }])
    );

    expect(rows[1]!.textContent).toContain("Can't open the folder:");
    expect(rows[1]!.textContent).toContain("waiting for repo");
    expect(
      within(rows[1]!).queryByRole("button", { name: /Open on the web/ })
    ).toBeNull();

    await teardown();
    mockApp(base);
    renderScreen(<Repos repos={[science!]} />, "home");
    expect(screen.queryByRole("button", { name: "Back" })).toBeNull();
  });

  test("renders rename proposals on the repos screen when no set is open", async () => {
    const proposal = base.renameProposals[0]!;
    const calls = mockApp(base);
    renderScreen(
      <Repos repos={[science!]} renameProposals={[proposal]} />,
      "home"
    );

    expect(screen.getByRole("heading", { name: "Set renamed?" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Keep history" }));
    await waitFor(() =>
      expect(argsOf(calls, "accept_rename")).toEqual([
        {
          repo: proposal.repo,
          oldSetId: proposal.oldSetId,
          newFile: proposal.newFile,
        },
      ])
    );
  });

  test("sticky repos header uses registered bg-paper token instead of unregistered bg-panel", () => {
    mockApp(base);
    const { container } = renderScreen(<Repos repos={[science!]} />);
    const stickyHeader = container.querySelector(".sticky");
    expect(stickyHeader).not.toBeNull();
    expect(stickyHeader?.className).toContain("bg-paper");
    expect(stickyHeader?.className).not.toContain("bg-panel");
  });

  test("marks repos with a paused conflict and opens them on demand via Choose versions", async () => {
    const calls = mockApp(base);
    const paused = repo("canopy Project", {
      pausedConflict: {
        mode: "merge",
        set: "canopy ambient outro",
        targetBranch: "main",
        sourceBranch: "ambient-mix",
        resolved: 1,
        total: 3,
      },
    });
    renderScreen(<Repos repos={[paused, repo("clean Project")]} />, "repos");

    expect(screen.getByText("Versions to choose · 1/3 resolved")).toBeTruthy();
    const chooseBtn = screen.getByRole("button", { name: "Choose versions" });
    fireEvent.click(chooseBtn);
    await waitFor(() =>
      expect(argsOf(calls, "open_merge_conflict")).toEqual([
        { repo: "/Music/canopy Project" },
      ])
    );
  });
});
