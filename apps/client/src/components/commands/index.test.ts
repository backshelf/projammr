import { describe, expect, it, mock } from "bun:test";

import { GLOBAL_SCOPE, parseCombo } from "@workspace/ui/lib/keymap";

// `TRACK_COMMANDS` imports server actions that load `server-only`; `mock.module`
// is not hoisted, so it runs before the dynamic imports below.
mock.module("server-only", () => ({}));

const { matchActions } =
  await import("@/components/command-palette/action-context");
const { COMMANDS } = await import("@/components/commands/index");

describe("COMMANDS", () => {
  it("declares every id once", () => {
    const ids = COMMANDS.map((command) => command.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("declares only keys the grammar can read", () => {
    for (const command of COMMANDS) {
      for (const key of command.keys ?? []) {
        expect(parseCombo(key)).not.toBeNull();
      }
    }
  });

  it("has no same-scope duplicate combo", () => {
    const byScope = new Map<string, Map<string, string[]>>();
    for (const command of COMMANDS) {
      const scope = command.scope ?? GLOBAL_SCOPE;
      const combos = byScope.get(scope) ?? new Map<string, string[]>();
      byScope.set(scope, combos);
      for (const key of command.keys ?? []) {
        const ids = combos.get(key) ?? [];
        ids.push(command.id);
        combos.set(key, ids);
      }
    }

    const duplicates = [...byScope.entries()].flatMap(([scope, combos]) =>
      [...combos.entries()]
        .filter(([, ids]) => ids.length > 1)
        .map(([combo, ids]) => ({ scope, combo, ids }))
    );

    expect(duplicates).toEqual([]);
  });
});

describe("matchActions", () => {
  const project = { group: "Go to", label: "Project" };
  const track = { group: "New", label: "Track" };
  const rows = [project, track];

  it("matches `group label` case-insensitively and returns all rows for blank queries", () => {
    expect(matchActions(rows, "go to project")).toEqual([project]);
    expect(matchActions(rows, "PROJECT")).toEqual([project]);
    expect(matchActions(rows, "new")).toEqual([track]);
    expect(matchActions(rows, "session")).toEqual([]);
    expect(matchActions(rows, "")).toEqual(rows);
    expect(matchActions(rows, "   ")).toEqual(rows);
  });
});
