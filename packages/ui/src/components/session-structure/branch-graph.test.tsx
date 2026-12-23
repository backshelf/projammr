import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import type { SessionCommit, SessionSave } from "@workspace/api/api";
import type { SessionBranch } from "@workspace/ui/lib/commit-log";
import { defaultFormatters } from "@workspace/ui/lib/formatters";
import { afterEach, describe, expect, it, mock } from "bun:test";
import { BranchGraph, type BranchGraphCompare } from "./branch-graph";
import { buildBranchGraph, compareGraphNodes } from "./branch-graph-layout";

afterEach(cleanup);

const T0 = Date.UTC(2026, 5, 1, 10, 0, 0);
const HOUR = 3_600_000;
const iso = (hours: number) => new Date(T0 + hours * HOUR).toISOString();
const asOf = new Date(T0 + 24 * HOUR);
const format = defaultFormatters("UTC");

const hash = (label: string) => label.padEnd(64, "0");

const makeSave = (id: number, hours: number, branchId: number): SessionSave =>
  ({
    id,
    createdAt: iso(hours),
    updatedAt: iso(hours),
    sessionId: 1,
    projectId: 1,
    fileUpdatedAt: iso(hours),
    fingerprint: null,
    machineName: "studio",
    machineId: null,
    source: "dit",
    meta: null,
    hash: hash(`s-${id}`),
    xmlHash: null,
    tree: null,
    side: null,
    raw: null,
    viewOnly: false,
    unreadable: false,
    contentState: "stored",
    branchId,
    branch: null,
  }) as SessionSave;

const makeCommit = (
  id: number,
  label: string,
  branch: string,
  branchId: number,
  hours: number,
  saveId: number,
  parentHash: string | null,
  extra: Partial<SessionCommit> = {}
): SessionCommit => {
  const save = makeSave(saveId, hours, branchId);
  return {
    id,
    hash: hash(label),
    message: label,
    kind: "user",
    committedAt: iso(hours),
    machineName: "studio",
    machineId: null,
    authorId: "u1",
    authorName: "Alex",
    branch,
    parentHash,
    mergeParentHash: null,
    saveHash: save.hash,
    samplesReferenced: 0,
    samplesHeld: 0,
    timeInSet: null,
    saves: [save],
    ...extra,
  } as SessionCommit;
};

const BRANCHES: SessionBranch[] = [
  {
    id: 1,
    name: "main",
    headCommitHash: hash("main-2"),
    isCurrent: true,
    lastCommitAt: iso(6),
    lastSaveAt: iso(6),
    commitCount: 2,
    saveCount: 2,
  },
  {
    id: 2,
    name: "alt-mix",
    headCommitHash: hash("alt-2"),
    isCurrent: false,
    lastCommitAt: iso(8),
    lastSaveAt: iso(8),
    commitCount: 2,
    saveCount: 2,
  },
];

// Topology:
//   main-1 (h=0, save=10)
//     ├── main-2 (h=6, save=20)
//     └── alt-1 (h=3, save=30) -> alt-2 (h=8, save=40)
const C_MAIN_1 = makeCommit(1, "main-1", "main", 1, 0, 10, null);
const C_ALT_1 = makeCommit(2, "alt-1", "alt-mix", 2, 3, 30, C_MAIN_1.hash);
const C_MAIN_2 = makeCommit(3, "main-2", "main", 1, 6, 20, C_MAIN_1.hash);
const C_ALT_2 = makeCommit(4, "alt-2", "alt-mix", 2, 8, 40, C_ALT_1.hash);
const COMMITS = [C_ALT_2, C_MAIN_2, C_ALT_1, C_MAIN_1];

describe("buildBranchGraph", () => {
  it("assigns stable branch lanes, detects fork edges and fork points, and labels branch heads", () => {
    const model = buildBranchGraph({
      commits: COMMITS,
      branches: BRANCHES,
      activeBranch: "alt-mix",
    });

    expect(
      model.lanes.map((lane) => [lane.name, lane.index, lane.isActive])
    ).toEqual([
      ["main", 0, false],
      ["alt-mix", 1, true],
    ]);

    const byId = new Map(model.nodes.map((node) => [node.id, node]));
    expect(byId.get(C_ALT_2.id)?.headBranches).toEqual(["alt-mix"]);
    expect(byId.get(C_MAIN_2.id)?.headBranches).toEqual(["main"]);
    expect(byId.get(C_ALT_1.id)?.forkedFromBranch).toBe("main");
    expect(byId.get(C_MAIN_1.id)?.isForkPoint).toBe(true);

    const forkEdges = model.edges.filter((edge) => edge.isFork);
    expect(forkEdges).toHaveLength(1);
    expect(forkEdges[0]).toMatchObject({
      fromLane: 1,
      toLane: 0,
      branch: "alt-mix",
      isFork: true,
    });
  });

  it("orders cross-branch compare endpoints chronologically regardless of pick order", () => {
    const model = buildBranchGraph({ commits: COMMITS, branches: BRANCHES });
    const main2 = model.nodes.find((n) => n.id === C_MAIN_2.id)!;
    const alt2 = model.nodes.find((n) => n.id === C_ALT_2.id)!;

    expect(compareGraphNodes(alt2, main2)).toEqual({ fromId: 20, toId: 40 });
    expect(compareGraphNodes(main2, alt2)).toEqual({ fromId: 20, toId: 40 });
    expect(compareGraphNodes(main2, main2)).toBeNull();
  });

  it("emits a merge edge and mergedFromBranch for 2-parent merge commits", () => {
    const mergeCommit = makeCommit(
      5,
      "merge-alt",
      "main",
      1,
      10,
      50,
      C_MAIN_2.hash,
      {
        mergeParentHash: C_ALT_2.hash,
      }
    );
    const branches: SessionBranch[] = [
      { ...BRANCHES[0]!, headCommitHash: mergeCommit.hash, commitCount: 3 },
      BRANCHES[1]!,
    ];

    const model = buildBranchGraph({
      commits: [mergeCommit, ...COMMITS],
      branches,
      activeBranch: "main",
    });

    const mergeNode = model.nodes.find((n) => n.id === mergeCommit.id)!;
    const alt2Node = model.nodes.find((n) => n.id === C_ALT_2.id)!;
    expect(mergeNode.mergeParentHash).toBe(C_ALT_2.hash);
    expect(mergeNode.mergedFromBranch).toBe("alt-mix");

    const mergeEdges = model.edges.filter((edge) => edge.isMerge);
    expect(mergeEdges).toHaveLength(1);
    expect(mergeEdges[0]).toEqual({
      fromRow: mergeNode.row,
      fromLane: 0,
      toRow: alt2Node.row,
      toLane: 1,
      branch: "alt-mix",
      isFork: false,
      isMerge: true,
      isActive: true,
    });
  });

  it("preserves mergeParentHash without adding a dangling edge when the merge parent is not loaded", () => {
    const mergeCommit = makeCommit(
      5,
      "merge-external",
      "main",
      1,
      10,
      50,
      C_MAIN_2.hash,
      {
        mergeParentHash: hash("unloaded-branch-tip"),
      }
    );

    const model = buildBranchGraph({
      commits: [mergeCommit, C_MAIN_2, C_MAIN_1],
      branches: [BRANCHES[0]!],
      activeBranch: "main",
    });

    const mergeNode = model.nodes.find((n) => n.id === mergeCommit.id)!;
    expect(mergeNode.mergeParentHash).toBe(hash("unloaded-branch-tip"));
    expect(mergeNode.mergedFromBranch).toBeNull();
    expect(model.edges.filter((edge) => edge.isMerge)).toHaveLength(0);
  });
});

describe("BranchGraph", () => {
  it("renders null when commits are empty", () => {
    const { container } = render(
      <BranchGraph commits={[]} onCompare={() => {}} asOf={asOf} />
    );
    expect(container.firstChild).toBeNull();
  });

  it("renders branch lanes, fork edges, head labels, and supports click-to-compare across branches", () => {
    const compares: BranchGraphCompare[] = [];
    const onSelectBranch = mock<(name: string) => void>();

    render(
      <BranchGraph
        commits={COMMITS}
        branches={BRANCHES}
        activeBranch="main"
        marked={{ from: 10, to: 20 }}
        format={format}
        asOf={asOf}
        onCompare={(c) => compares.push(c)}
        onSelectBranch={onSelectBranch}
      />
    );

    expect(document.querySelector('[data-fork-edge="true"]')).toBeTruthy();
    expect(document.querySelector('[data-branch-label="main"]')).toBeTruthy();
    expect(
      document.querySelector('[data-branch-label="alt-mix"]')
    ).toBeTruthy();

    const alt2Btn = document.querySelector(
      `[data-commit="${C_ALT_2.id}"]`
    ) as HTMLButtonElement;
    const main2Btn = document.querySelector(
      `[data-commit="${C_MAIN_2.id}"]`
    ) as HTMLButtonElement;
    const main1Btn = document.querySelector(
      `[data-commit="${C_MAIN_1.id}"]`
    ) as HTMLButtonElement;
    const alt1Btn = document.querySelector(
      `[data-commit="${C_ALT_1.id}"]`
    ) as HTMLButtonElement;

    expect(alt1Btn.dataset.fork).toBe("true");
    expect(main1Btn.dataset.forkPoint).toBe("true");
    expect(main1Btn.dataset.marked).toBe("from");
    expect(main2Btn.dataset.marked).toBe("to");

    // Click commit on alt-mix, then click commit on main -> cross-branch compare!
    fireEvent.click(alt2Btn);
    expect(compares).toEqual([]);
    expect(alt2Btn.dataset.marked).toBe("anchor");

    fireEvent.click(main2Btn);
    expect(compares).toEqual([{ fromId: 20, toId: 40 }]);

    // Clicking a branch lane chip switches branches.
    fireEvent.click(screen.getByRole("button", { name: "alt-mix" }));
    expect(onSelectBranch).toHaveBeenCalledWith("alt-mix");
  });

  it("supports keyboard navigation with arrows, Home/End, Enter/Space compare, and Escape clear", () => {
    const compares: BranchGraphCompare[] = [];
    const onClear = mock<() => void>();

    render(
      <BranchGraph
        commits={COMMITS}
        branches={BRANCHES}
        activeBranch="main"
        format={format}
        asOf={asOf}
        onCompare={(c) => compares.push(c)}
        onClear={onClear}
      />
    );

    const group = screen.getByRole("group", { name: "Branch commit graph" });
    const alt2Btn = document.querySelector(
      `[data-commit="${C_ALT_2.id}"]`
    ) as HTMLButtonElement;
    const main2Btn = document.querySelector(
      `[data-commit="${C_MAIN_2.id}"]`
    ) as HTMLButtonElement;
    const main1Btn = document.querySelector(
      `[data-commit="${C_MAIN_1.id}"]`
    ) as HTMLButtonElement;

    // Roving tabindex starts on the newest commit (alt-2).
    expect(alt2Btn.tabIndex).toBe(0);
    expect(main2Btn.tabIndex).toBe(-1);

    act(() => {
      alt2Btn.focus();
    });
    fireEvent.keyDown(group, { key: "Enter" }); // Anchor alt-2 (save 40)
    fireEvent.keyDown(group, { key: "ArrowDown" }); // Move to main-2 (save 20)
    expect(document.activeElement).toBe(main2Btn);
    fireEvent.keyDown(group, { key: " " }); // Space compares alt-2 with main-2!
    expect(compares).toEqual([{ fromId: 20, toId: 40 }]);

    fireEvent.keyDown(group, { key: "End" });
    expect(document.activeElement).toBe(main1Btn);
    fireEvent.keyDown(group, { key: "Home" });
    expect(document.activeElement).toBe(alt2Btn);

    fireEvent.keyDown(group, { key: "Escape" });
    expect(onClear).toHaveBeenCalledTimes(1);

    // Pressing Escape while an anchor selection is pending clears only the
    // pending anchor without also calling onClear(); a second Escape calls onClear().
    onClear.mockClear();
    fireEvent.keyDown(group, { key: "Enter" });
    expect(alt2Btn.dataset.marked).toBe("anchor");
    fireEvent.keyDown(group, { key: "Escape" });
    expect(alt2Btn.dataset.marked).toBeUndefined();
    expect(onClear).not.toHaveBeenCalled();

    fireEvent.keyDown(group, { key: "Escape" });
    expect(onClear).toHaveBeenCalledTimes(1);
  });

  it("renders a curved Bezier merge edge, distinct merge node, and accessible merge description", () => {
    const mergeCommit = makeCommit(
      5,
      "merge-alt",
      "main",
      1,
      10,
      50,
      C_MAIN_2.hash,
      {
        mergeParentHash: C_ALT_2.hash,
      }
    );
    const mergeUnloaded = makeCommit(
      6,
      "merge-archived",
      "main",
      1,
      12,
      60,
      mergeCommit.hash,
      { mergeParentHash: hash("archived-tip") }
    );
    const branches: SessionBranch[] = [
      { ...BRANCHES[0]!, headCommitHash: mergeUnloaded.hash, commitCount: 4 },
      BRANCHES[1]!,
    ];

    render(
      <BranchGraph
        commits={[mergeUnloaded, mergeCommit, ...COMMITS]}
        branches={branches}
        activeBranch="main"
        format={format}
        asOf={asOf}
        onCompare={() => {}}
      />
    );

    const mergeEdge = document.querySelector(
      'path[data-merge-edge="true"]'
    ) as SVGPathElement | null;
    expect(mergeEdge).toBeTruthy();
    expect(mergeEdge!.getAttribute("d")).toContain(" C ");
    expect(mergeEdge!.getAttribute("stroke-dasharray")).toBeNull();
    expect(mergeEdge!.getAttribute("class")).toContain("stroke-art");

    const mergeNodes = document.querySelectorAll('g[data-merge-node="true"]');
    expect(mergeNodes).toHaveLength(2);

    const mergeBtn = document.querySelector(
      `[data-commit="${mergeCommit.id}"]`
    ) as HTMLButtonElement;
    expect(mergeBtn.dataset.merge).toBe("true");
    expect(mergeBtn.getAttribute("aria-label")).toContain(
      "merge commit from alt-mix"
    );
    expect(mergeBtn.textContent).toContain("merged alt-mix");

    const unloadedBtn = document.querySelector(
      `[data-commit="${mergeUnloaded.id}"]`
    ) as HTMLButtonElement;
    expect(unloadedBtn.dataset.merge).toBe("true");
    expect(unloadedBtn.getAttribute("aria-label")).toContain("merge commit");
    expect(unloadedBtn.textContent).toContain("merge");
  });

  it("expands branch lane chips and commit rows to 44px on coarse pointers", () => {
    const orig = window.matchMedia;
    window.matchMedia = ((query: string) => ({
      matches: query.includes("coarse"),
      media: query,
      addEventListener() {},
      removeEventListener() {},
    })) as unknown as typeof window.matchMedia;
    try {
      render(
        <BranchGraph
          commits={COMMITS}
          branches={BRANCHES}
          activeBranch="main"
          format={format}
          asOf={asOf}
          onCompare={() => {}}
          onSelectBranch={() => {}}
        />
      );
      const chip = screen.getByRole("button", { name: "alt-mix" });
      expect(chip.className).toContain("coarse:min-h-11");
      const row = document.querySelector(`[data-commit="${C_ALT_2.id}"]`)!
        .parentElement as HTMLElement;
      expect(row.style.height).toBe("44px");
    } finally {
      window.matchMedia = orig;
    }
  });

  it("reflows commit rows to two lines on phones and aligns SVG lane dots to the 64px phone row centers", () => {
    const orig = window.matchMedia;
    window.matchMedia = ((query: string) => ({
      matches: query.includes("768"),
      media: query,
      addEventListener() {},
      removeEventListener() {},
    })) as unknown as typeof window.matchMedia;
    try {
      const { container } = render(
        <BranchGraph
          commits={COMMITS}
          branches={BRANCHES}
          activeBranch="main"
          marked={{ from: 10, to: 20 }}
          format={format}
          asOf={asOf}
          onCompare={() => {}}
        />
      );
      const rows = [...container.querySelectorAll<HTMLLIElement>("ul > li")];
      expect(rows).toHaveLength(COMMITS.length);
      for (const row of rows) {
        expect(row.style.height).toBe("64px");
      }

      const svg = container.querySelector("svg")!;
      expect(svg.getAttribute("height")).toBe(String(COMMITS.length * 64));

      const firstBtn = container.querySelector<HTMLButtonElement>(
        `[data-commit="${C_ALT_2.id}"]`
      )!;
      expect(firstBtn.className).toContain("phone:flex-wrap");
      const message = [...firstBtn.querySelectorAll("span")].find(
        (el) => el.textContent === C_ALT_2.message
      )!;
      expect(message.className).toContain("phone:order-1");
      expect(message.className).toContain("phone:basis-full");

      const firstCircle = svg.querySelector("g > circle")!;
      expect(firstCircle.getAttribute("cy")).toBe("32");
    } finally {
      window.matchMedia = orig;
    }
  });
});
