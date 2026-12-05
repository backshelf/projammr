import { afterEach, describe, expect, test } from "bun:test";
import { emit } from "@tauri-apps/api/event";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { waitFor } from "@workspace/test/wait-for";

import fixture from "../fixtures/snapshot.json";
import { STATE_EVENT, type Snapshot } from "./ipc";
import { createPushedStore, createSnapshotStore } from "./store";

const snapshot = fixture as Snapshot;

afterEach(() => clearMocks());

describe("snapshot store", () => {
  test("hydrates from get_snapshot, applies dit://state pushes, and stops listening when unsubscribed", async () => {
    mockIPC(() => snapshot, { shouldMockEvents: true });
    const store = createSnapshotStore();
    expect(store.getState().snapshot).toBeNull();

    let told = 0;
    const unsubscribe = store.subscribe(() => told++);
    await waitFor(() => expect(store.getState().snapshot).toEqual(snapshot));
    const before = told;

    const next: Snapshot = { ...snapshot, barTitle: "science123 ● 4" };
    await emit(STATE_EVENT, next);
    expect(store.getState().snapshot).toEqual(next);
    expect(told).toBe(before + 1);

    unsubscribe();
    await new Promise((resolve) => setTimeout(resolve, 0));
    await emit(STATE_EVENT, { ...snapshot, barTitle: "ignored" });
    expect(store.getState().snapshot).toEqual(next);
  });

  test("preserves a dit://state push that lands before get_snapshot resolves", async () => {
    const next: Snapshot = { ...snapshot, barTitle: "newer" };
    let answer: (value: Snapshot) => void = () => {};
    mockIPC(() => new Promise<Snapshot>((resolve) => (answer = resolve)), {
      shouldMockEvents: true,
    });
    const store = createSnapshotStore();
    const unsubscribe = store.subscribe(() => {});

    await waitFor(() => expect(answer).not.toBeUndefined());
    await emit(STATE_EVENT, next);
    answer(snapshot);
    await Promise.resolve();

    expect(store.getState().snapshot).toEqual(next);
    unsubscribe();
  });

  test("surfaces a failed get_snapshot as error", async () => {
    mockIPC(
      () => {
        throw "the daemon is not up";
      },
      { shouldMockEvents: true }
    );
    const store = createSnapshotStore();
    const unsubscribe = store.subscribe(() => {});

    await waitFor(() =>
      expect(store.getState().error).toBe("the daemon is not up")
    );
    unsubscribe();
  });

  test("ignores pushed events that arrive after unsubscribe before unlisten resolves", async () => {
    let push: ((value: number) => void) | null = null;
    let resolveUnlisten: ((off: () => void) => void) | null = null;
    let unsubscribed = false;

    const store = createPushedStore<number, { value: number | null }>({
      initial: { value: null },
      listen: (handler) => {
        push = handler;
        return new Promise((resolve) => {
          resolveUnlisten = resolve;
        });
      },
      read: () => new Promise(() => {}),
      have: (value) => ({ value }),
      failed: () => ({ value: null }),
    });

    const unsubscribe = store.subscribe(() => {});
    expect(push).not.toBeNull();
    unsubscribe();

    push!(42);
    expect(store.getState().value).toBeNull();

    resolveUnlisten!(() => {
      unsubscribed = true;
    });
    await waitFor(() => expect(unsubscribed).toBe(true));
  });
});
