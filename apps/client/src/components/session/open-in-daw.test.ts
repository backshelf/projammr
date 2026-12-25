import type { Machine, MachinePresence } from "@workspace/api/api";
import { describe, expect, it } from "bun:test";
import {
  holderOfRepo,
  holderOfSession,
  openInDawTarget,
  restoreHolderOfSession,
} from "./open-in-daw";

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

const presence = (over: Partial<MachinePresence>): MachinePresence =>
  ({
    id: "m1",
    name: "studio",
    tracksRepo: false,
    openingThis: false,
    ...over,
  }) as MachinePresence;

describe("holderOfSession and restoreHolderOfSession", () => {
  it("requires a repo-tracking machine for Open in DAW, but allows any online machine for Restore", () => {
    const untrackedOnly = [presence({ name: "laptop", tracksRepo: false })];
    expect(holderOfSession(untrackedOnly)).toBeNull();
    expect(restoreHolderOfSession(untrackedOnly)).toEqual({ name: "laptop" });

    const mixed = [
      presence({ id: "m1", name: "laptop", tracksRepo: false }),
      presence({ id: "m2", name: "studio", tracksRepo: true }),
    ];
    expect(holderOfSession(mixed)).toEqual({ name: "studio" });
    expect(restoreHolderOfSession(mixed)).toEqual({ name: "studio" });

    expect(holderOfSession([])).toBeNull();
    expect(restoreHolderOfSession([])).toBeNull();
  });
});

describe("openInDawTarget", () => {
  it("omits ?branch= for default/main and URL-encodes non-default branches", () => {
    expect(openInDawTarget(9, { name: "studio" })).toEqual({
      href: "projammr://session/9",
      tooltip: "Opens the file on studio",
    });
    expect(openInDawTarget(9, { name: "studio" }, "main")).toEqual({
      href: "projammr://session/9",
      tooltip: "Opens the file on studio",
    });
    expect(openInDawTarget(9, { name: "studio" }, "vocal mix")).toEqual({
      href: "projammr://session/9?branch=vocal%20mix",
      tooltip: "Opens vocal mix on studio",
    });
    expect(openInDawTarget(9, null, "alt")).toEqual({
      href: null,
      tooltip:
        "Needs dit on the computer that has this set. Press to see how to get it.",
    });
  });
});
