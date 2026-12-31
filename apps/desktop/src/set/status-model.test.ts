import { describe, expect, test } from "bun:test";

import type { Snapshot } from "../ipc";
import { incomingLine, pushLines } from "./status-model";

type PushInput = Pick<Snapshot, "auth" | "connection" | "push">;

function state(overrides: Partial<PushInput> = {}): PushInput {
  return {
    auth: {
      state: "signed-in",
      host: "https://projammr.example",
      pending: null,
    },
    connection: "online",
    push: {
      state: "idle",
      pending: 0,
      message: null,
      progress: null,
    },
    ...overrides,
  };
}

describe("pushLines", () => {
  test("returns empty when online and idle", () => {
    expect(pushLines(state())).toEqual([]);
  });

  test("returns non-retryable no-hub info when not signed in", () => {
    expect(pushLines(state({ connection: "no-hub" }))).toEqual([
      { key: "no-hub", text: "Not signed in.", tone: "info" },
    ]);
  });

  test("surfaces failed pushes as retryable problem alerts", () => {
    expect(
      pushLines(
        state({
          connection: "refused",
          push: {
            state: "failed",
            pending: 1,
            message: "Over the storage limit",
            progress: null,
          },
        })
      )
    ).toEqual([
      {
        key: "refused",
        text: "projammr.example refused the push: Over the storage limit.",
        tone: "problem",
        retryable: true,
      },
    ]);
  });

  test("surfaces connection === refused even when push.state is not failed", () => {
    expect(
      pushLines(
        state({
          connection: "refused",
          push: {
            state: "idle",
            pending: 0,
            message: null,
            progress: null,
          },
        })
      )
    ).toEqual([
      {
        key: "refused",
        text: "projammr.example refused the push.",
        tone: "problem",
        retryable: true,
      },
    ]);
  });

  test("surfaces waiting state with backoff message and pending repo count even when connection is offline", () => {
    expect(
      pushLines(
        state({
          connection: "offline",
          push: {
            state: "waiting",
            pending: 1,
            message: "The hub is unreachable.",
            progress: null,
          },
        })
      )
    ).toEqual([
      {
        key: "waiting",
        text: "The hub is unreachable. 1 repo queued locally.",
        tone: "info",
        retryable: true,
      },
    ]);

    expect(
      pushLines(
        state({
          connection: "offline",
          push: {
            state: "waiting",
            pending: 3,
            message: "Rate limited, retrying in 60s",
            progress: null,
          },
        })
      )
    ).toEqual([
      {
        key: "waiting",
        text: "Rate limited, retrying in 60s. 3 repos queued locally.",
        tone: "info",
        retryable: true,
      },
    ]);

    expect(
      pushLines(
        state({
          connection: "offline",
          push: {
            state: "waiting",
            pending: 0,
            message: null,
            progress: null,
          },
        })
      )
    ).toEqual([
      {
        key: "waiting",
        text: "Can\u2019t reach projammr.example. Saves and commits are kept here.",
        tone: "info",
        retryable: true,
      },
    ]);
  });

  test("surfaces offline when idle and pushing with progress counts", () => {
    expect(pushLines(state({ connection: "offline" }))).toEqual([
      {
        key: "offline",
        text: "Can\u2019t reach projammr.example. Saves and commits are kept here and will push when it\u2019s back.",
        tone: "info",
      },
    ]);

    expect(
      pushLines(
        state({
          push: {
            state: "pushing",
            pending: 2,
            message: null,
            progress: { done: 1, total: 3 },
          },
        })
      )
    ).toEqual([
      {
        key: "pushing",
        text: "Pushing to projammr.example\u2026 1 of 3 repos",
        tone: "info",
      },
    ]);
  });
});

describe("another computer's commits", () => {
  const refused = state({
    connection: "refused",
    push: {
      state: "failed",
      pending: 1,
      message: "projammr.example refused the push: not a fast-forward.",
      progress: null,
    },
  });
  const incoming = {
    count: 3,
    machine: "spenbook",
    diverged: false,
    step: null,
  };

  test("a push refused as not a fast-forward offers no retry", () => {
    const lines = pushLines(refused);
    expect(lines.map((line) => line.key)).toEqual(["diverged"]);
    expect(lines[0]?.retryable).toBeUndefined();
    expect(
      pushLines({ ...refused, incoming: { ...incoming, diverged: true } }, true)
    ).toEqual([]);
  });

  test("an open set is told to close before its button appears", () => {
    expect(incomingLine({ live: true, incoming }, "script")).toMatchObject({
      text: "3 newer commits from spenbook. Close this set in Live to get them.",
      retryable: false,
    });
    expect(incomingLine({ live: true, incoming }, "saves")).toMatchObject({
      text: "3 newer commits from spenbook.",
      button: "Get latest",
      retryable: true,
    });
  });
});
