import { afterEach, describe, expect, test } from "bun:test";
import { emit } from "@tauri-apps/api/event";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import type { DeepDiff } from "@workspace/session-diff";

import fixture from "../fixtures/snapshot.json";
import { call, onState, pickFolder, pickFolders } from "./bridge";
import type { Snapshot } from "./ipc";
import { STATE_EVENT } from "./ipc";

const snapshot = fixture as Snapshot;

afterEach(() => clearMocks());

describe("bridge", () => {
  test("call forwards commands and args and rejects with backend errors", async () => {
    const seen: [string, unknown][] = [];
    mockIPC((command, payload) => {
      seen.push([command, payload]);
      if (command === "sign_out") throw "no such set";
      if (command === "get_snapshot") return snapshot;
      return undefined;
    });

    expect(await call("get_snapshot")).toEqual(snapshot);
    await call("commit", { set: "science123", message: "added strings" });
    await expect(call("sign_out")).rejects.toBe("no such set");
    expect(seen).toEqual([
      ["get_snapshot", {}],
      ["commit", { set: "science123", message: "added strings" }],
      ["sign_out", {}],
    ]);
  });

  test("call forwards get_deep_diff with no args and returns DeepDiff or null", async () => {
    const deep: DeepDiff = {
      tracks: [],
      sections: [],
      samplesReplaced: ["kick.wav"],
      truncated: false,
    };
    const seen: [string, unknown][] = [];
    let answer: DeepDiff | null = deep;
    mockIPC((command, payload) => {
      seen.push([command, payload]);
      if (command === "get_deep_diff") return answer;
      return undefined;
    });

    expect(await call("get_deep_diff")).toEqual(deep);
    answer = null;
    expect(await call("get_deep_diff")).toBeNull();
    expect(seen).toEqual([
      ["get_deep_diff", {}],
      ["get_deep_diff", {}],
    ]);
  });

  test("onState delivers dit://state payloads until unsubscribed", async () => {
    mockIPC(() => undefined, { shouldMockEvents: true });
    const got: Snapshot[] = [];
    const stop = await onState((next) => got.push(next));

    await emit(STATE_EVENT, snapshot);
    stop();
    await new Promise((resolve) => setTimeout(resolve, 0));
    await emit(STATE_EVENT, { ...snapshot, barTitle: "later" });

    expect(got).toEqual([snapshot]);
  });

  test("folder pickers hold panel open around dialog and release even on error", async () => {
    const seen: [string, unknown][] = [];
    mockIPC((command, payload) => {
      seen.push([command, payload]);
      if (command === "plugin:dialog|open") return "/Users/me/Music";
      return undefined;
    });

    expect(await pickFolder()).toBe("/Users/me/Music");
    expect(seen).toEqual([
      ["set_picking_folder", { picking: true }],
      ["plugin:dialog|open", { options: { directory: true } }],
      ["set_picking_folder", { picking: false }],
    ]);

    seen.length = 0;
    mockIPC((command, payload) => {
      seen.push([command, payload]);
      if (command === "plugin:dialog|open") throw "dialog failed";
      return undefined;
    });

    await expect(pickFolders()).rejects.toBe("dialog failed");
    expect(seen).toEqual([
      ["set_picking_folder", { picking: true }],
      ["plugin:dialog|open", { options: { directory: true, multiple: true } }],
      ["set_picking_folder", { picking: false }],
    ]);
  });
});
