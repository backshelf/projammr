import { afterEach, describe, expect, test } from "bun:test";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { waitFor } from "@workspace/test/wait-for";

import fixture from "../fixtures/backfill.json";
import { createBackfillStore } from "./backfill/store";
import {
  parseBackfillView,
  type BackfillCommands,
  type BackfillFolderState,
  type BackfillTarget,
  type BackfillView,
} from "./backfill-ipc";

afterEach(() => clearMocks());

type Widen<T> = T extends string
  ? string
  : T extends readonly (infer E)[]
    ? Widen<E>[]
    : T extends object
      ? { [K in keyof T]: Widen<T[K]> }
      : T;

type ElementOf<T> = T extends readonly (infer E)[] ? E : never;
type KeysOf<S> = S extends unknown ? keyof S : never;
type PropOf<S, K> = S extends unknown
  ? K extends keyof S
    ? S[K]
    : never
  : never;

type Known<F, S> = F extends readonly unknown[]
  ? Known<ElementOf<F>, ElementOf<NonNullable<S>>>[]
  : F extends object
    ? {
        [K in keyof F]: K extends KeysOf<NonNullable<S>>
          ? Known<F[K], PropOf<NonNullable<S>, K>>
          : never;
      }
    : F;

const wide = fixture satisfies Widen<BackfillView>;
wide satisfies Known<typeof fixture, Widen<BackfillView>>;

// @ts-expect-error backfill_find is not a command
type NoBackfillFind = BackfillCommands["backfill_find"];
const _noBackfillFind: NoBackfillFind | undefined = undefined;
void _noBackfillFind;

const FOLDER_STATES: BackfillFolderState["state"][] = [
  "idle",
  "reading",
  "checked",
  "waiting",
  "committing",
  "uploading",
  "waiting-for-hub",
  "done",
  "paused",
  "failed",
];

const TARGET_KINDS: BackfillTarget["kind"][] = [
  "session",
  "track",
  "new-track",
];

describe("backfill IPC contract", () => {
  test("fixtures/backfill.json parses cleanly and covers all states, target kinds, and doubt kinds", () => {
    const view = parseBackfillView(fixture);
    expect(view).toEqual(fixture as unknown as BackfillView);

    const seenStates = new Set(view.folders.map((f) => f.state.state));
    for (const state of FOLDER_STATES) expect(seenStates.has(state)).toBe(true);

    const seenTargets = new Set(
      view.chosen?.sets
        .map((s) => s.target?.kind)
        .filter((k): k is BackfillTarget["kind"] => k !== undefined)
    );
    for (const kind of TARGET_KINDS) expect(seenTargets.has(kind)).toBe(true);

    const seenDoubts = new Set(
      view.chosen?.sets
        .map((s) => s.doubt?.kind)
        .filter((k): k is "unreadable" | "unrecorded" => k !== undefined)
    );
    expect(seenDoubts).toEqual(new Set(["unreadable", "unrecorded"]));
  });

  test("parseBackfillView rejects invalid steps, missing/extra keys, bad folder states, and bad target kinds", () => {
    expect(() => parseBackfillView({ ...fixture, step: "running" })).toThrow(
      "$.step"
    );

    const missing = Object.fromEntries(
      Object.entries(fixture).filter(([key]) => key !== "error")
    );
    expect(() => parseBackfillView(missing)).toThrow("expected keys");
    expect(() => parseBackfillView({ ...fixture, extra: true })).toThrow(
      "expected keys"
    );

    expect(() =>
      parseBackfillView({
        ...fixture,
        folders: [{ ...fixture.folders[0], state: { state: "unknown" } }],
      })
    ).toThrow("$.folders[0].state");
    expect(() =>
      parseBackfillView({
        ...fixture,
        folders: [
          {
            ...fixture.folders[0],
            state: { state: "uploading", sent: "3", of: 9 },
          },
        ],
      })
    ).toThrow("$.folders[0].state.sent");

    expect(() =>
      parseBackfillView({
        ...fixture,
        chosen: {
          ...fixture.chosen,
          sets: [
            { ...fixture.chosen.sets[0], target: { kind: "project", id: 1 } },
          ],
        },
      })
    ).toThrow("$.chosen.sets[0].target.kind");
  });

  test("createBackfillStore validates get_backfill payloads through parseBackfillView", async () => {
    mockIPC(() => ({ ...fixture, step: "invalid-step" }), {
      shouldMockEvents: true,
    });
    const store = createBackfillStore();
    const unsubscribe = store.subscribe(() => {});
    await waitFor(() => expect(store.getState().error).toContain("$.step"));
    expect(store.getState().view).toBeNull();
    unsubscribe();
  });
});
