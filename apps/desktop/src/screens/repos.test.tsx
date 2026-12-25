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
    bound: true,
    failedBind: null,
    ...changes,
  };
}

async function openRowMenuItem(
  row: HTMLElement,
  name: string | RegExp
): Promise<void> {
  fireEvent.click(within(row).getByRole("button", { name: "Row actions" }));
  fireEvent.click(await screen.findByRole("menuitem", { name }));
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

    const filterStatus = screen.getByRole("status");
    expect(filterStatus.getAttribute("aria-live")).toBe("polite");
    expect(filterStatus.getAttribute("aria-atomic")).toBe("true");
    expect(filterStatus.className).toContain("sr-only");
    expect(filterStatus.textContent).toBe("");

    const filter = screen.getByLabelText("Filter repos");
    fireEvent.change(filter, { target: { value: "week" } });
    expect(titles()).toEqual(["last week"]);
    expect(filterStatus.textContent).toBe("");

    fireEvent.change(filter, { target: { value: "nothing like it" } });
    expect(screen.queryAllByRole("listitem")).toHaveLength(0);
    expect(filterStatus.textContent).toBe("No repo matches “nothing like it”.");
    expect(filterStatus.className).not.toContain("sr-only");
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

  test("unreachable row surfaces inline Relocate… button, holds panel during picker, and reports errors", async () => {
    let pickResult: string | null = "/Volumes/SSD/other Project";
    let failRelocate = false;
    const calls = mockApp(base, (command) => {
      if (command === "plugin:dialog|open") return pickResult;
      if (command === "relocate_repo" && failRelocate) {
        throw "That folder doesn't contain a dit repo.";
      }
    });
    renderScreen(<Repos repos={[science!, other!]} />);

    const rows = screen.getAllByRole("listitem");
    expect(
      within(rows[0]!).queryByRole("button", { name: "Relocate…" })
    ).toBeNull();
    const relocateBtn = within(rows[1]!).getByRole("button", {
      name: "Relocate…",
    });

    // Cancel picker: holds panel open/closed without calling relocate_repo.
    pickResult = null;
    fireEvent.click(relocateBtn);
    await waitFor(() =>
      expect(argsOf(calls, "set_picking_folder")).toEqual([
        { picking: true },
        { picking: false },
      ])
    );
    expect(argsOf(calls, "relocate_repo")).toHaveLength(0);

    // Choose folder: calls relocate_repo with oldPath and newPath.
    pickResult = "/Volumes/SSD/other Project";
    fireEvent.click(relocateBtn);
    await waitFor(() =>
      expect(argsOf(calls, "relocate_repo")).toEqual([
        {
          oldPath: other!.path,
          newPath: "/Volumes/SSD/other Project",
        },
      ])
    );

    // Refusal renders inline via ErrorLine.
    failRelocate = true;
    fireEvent.click(relocateBtn);
    expect(
      await within(rows[1]!).findByText(
        "That folder doesn't contain a dit repo."
      )
    ).toBeTruthy();
  });

  test("row overflow menu Untrack confirms inline, explains files stay on disk, and surfaces errors", async () => {
    let failUntrack = false;
    const calls = mockApp(base, (command) => {
      if (command === "untrack_repo" && failUntrack) {
        throw "Could not update repos.toml.";
      }
    });
    renderScreen(<Repos repos={[science!]} />);

    const row = screen.getAllByRole("listitem")[0]!;
    await openRowMenuItem(row, "Untrack");
    expect(
      within(row).getByText(
        /Your Ableton files and \.dit history stay on disk\./
      )
    ).toBeTruthy();

    // Cancel closes the strip without calling untrack_repo.
    fireEvent.click(within(row).getByRole("button", { name: "Cancel" }));
    expect(
      within(row).queryByText(/Your Ableton files and \.dit history/)
    ).toBeNull();
    expect(argsOf(calls, "untrack_repo")).toHaveLength(0);

    // Re-open and surface refusal inline.
    failUntrack = true;
    await openRowMenuItem(row, "Untrack");
    fireEvent.click(within(row).getByRole("button", { name: "Untrack" }));
    expect(
      await within(row).findByText("Could not update repos.toml.")
    ).toBeTruthy();

    // Confirm succeeds and calls untrack_repo.
    failUntrack = false;
    fireEvent.click(within(row).getByRole("button", { name: "Untrack" }));
    await waitFor(() =>
      expect(argsOf(calls, "untrack_repo")).toEqual([
        { path: science!.path },
        { path: science!.path },
      ])
    );
  });

  test("local-only row links to a hub project inline and handles load failures and offline state with Retry", async () => {
    const localRepo = repo("Halogen Live Project", {
      bound: false,
      failedBind: null,
      lastCommit: { message: "Tightened snare groove", at: NOW - 3_600_000 },
      lastActiveAt: NOW - 3_600_000,
    });
    let shouldFailList = true;
    const calls = mockApp(base, (command) => {
      if (command === "list_hub_projects") {
        if (shouldFailList) throw "Hub unreachable.";
        return [
          { id: 1, name: "Summer EP" },
          { id: 2, name: "Live Set 2025" },
        ];
      }
    });
    renderScreen(<Repos repos={[localRepo]} />);

    const row = screen.getAllByRole("listitem")[0]!;
    expect(row.textContent).toContain("Local only");
    await openRowMenuItem(row, "Link to project…");

    // Failed project fetch shows error and Retry button.
    expect(await within(row).findByText("Hub unreachable.")).toBeTruthy();
    shouldFailList = false;
    fireEvent.click(within(row).getByRole("button", { name: "Retry" }));

    // Loaded projects allow clicking Link to call bind_repo.
    const linkBtn = await within(row).findByRole("button", { name: "Link" });
    await waitFor(() => expect(linkBtn.hasAttribute("disabled")).toBe(false));
    fireEvent.click(linkBtn);
    await waitFor(() =>
      expect(argsOf(calls, "bind_repo")).toEqual([
        { path: localRepo.path, project: "Summer EP" },
      ])
    );

    // Offline state shows plain message and Retry button without silently failing.
    await teardown();
    mockApp(base);
    renderScreen(<Repos repos={[localRepo]} connection="offline" />);
    const offlineRow = screen.getAllByRole("listitem")[0]!;
    await openRowMenuItem(offlineRow, "Link to project…");
    expect(
      await within(offlineRow).findByText(
        "Offline — projects load when dit reconnects."
      )
    ).toBeTruthy();
    expect(
      within(offlineRow).getByRole("button", { name: "Retry" })
    ).toBeTruthy();
  });

  test("failed-bind row shows Link failed hint, offers one-click Retry link, and enforces one open expander at a time", async () => {
    const failedRepo = repo("Halogen Live Project", {
      bound: false,
      failedBind: { project: "Summer EP", message: "offline" },
      lastActiveAt: NOW,
    });
    const calls = mockApp(base, (command) => {
      if (command === "list_hub_projects") {
        return [{ id: 1, name: "Summer EP" }];
      }
    });
    renderScreen(<Repos repos={[failedRepo, science!]} />);

    const rows = screen.getAllByRole("listitem");
    expect(rows[0]!.textContent).toContain("Link failed");

    // One-click Retry link binds directly to the previously chosen project.
    await openRowMenuItem(rows[0]!, "Retry link");
    await waitFor(() =>
      expect(argsOf(calls, "bind_repo")).toEqual([
        { path: failedRepo.path, project: "Summer EP" },
      ])
    );

    // Single-expander guardrail: opening Untrack on row 2 closes Link strip on row 1.
    await openRowMenuItem(rows[0]!, "Link to project…");
    expect(
      await within(rows[0]!).findByRole("button", { name: "Link" })
    ).toBeTruthy();

    await openRowMenuItem(rows[1]!, "Untrack");
    expect(
      within(rows[1]!).getByText(/Your Ableton files and \.dit history/)
    ).toBeTruthy();
    expect(within(rows[0]!).queryByRole("button", { name: "Link" })).toBeNull();
  });
});
