import type { Machine } from "@workspace/api/api";
import { describe, expect, it } from "bun:test";
import { holderOfRepo } from "./open-in-daw";

const machine = (over: Partial<Machine>): Machine =>
  ({
    id: "m1",
    name: "studio",
    online: true,
    repoIds: [],
    pushedRepos: [],
    ...over,
  }) as Machine;

const pushed = (...ids: number[]): Machine["pushedRepos"] =>
  ids.map((id) => ({ id, name: `repo ${id}`, projectId: 1 }));

describe("holderOfRepo", () => {
  it("names an online machine that tracks the repo, even if it never pushed", () => {
    expect(
      holderOfRepo(
        [
          machine({ name: "offline", online: false, repoIds: [3] }),
          machine({ name: "studio", repoIds: [2, 3], pushedRepos: [] }),
        ],
        3
      )
    ).toEqual({ name: "studio" });
  });

  it("ignores pushed-only repos, offline machines, and rows without a repo", () => {
    expect(
      holderOfRepo([machine({ repoIds: [], pushedRepos: pushed(3) })], 3)
    ).toBeNull();
    expect(holderOfRepo([machine({ repoIds: [3] })], null)).toBeNull();
    expect(holderOfRepo([machine({ repoIds: [3] })], 9)).toBeNull();
    expect(
      holderOfRepo([machine({ online: false, repoIds: [3] })], 3)
    ).toBeNull();
  });
});
