import { afterEach, describe, expect, it, mock } from "bun:test";
import { stubGlobal, unstubAllGlobals } from "@workspace/test/globals";

import { copyText } from "./copy-text";

class FakeTextarea {
  value = "";
  readOnly = false;
  style: Record<string, string> = {};
  focus() {}
  select() {}
  setSelectionRange() {}
}

function stubDocument(execCommand: () => boolean) {
  stubGlobal("document", {
    createElement: () => new FakeTextarea(),
    body: {
      appendChild: () => {},
      removeChild: () => {},
    },
    execCommand,
  });
}

describe("copyText", () => {
  afterEach(() => unstubAllGlobals());

  it("uses the Clipboard API when available", async () => {
    const writeText = mock(() => Promise.resolve());
    stubGlobal("navigator", { clipboard: { writeText } });

    expect(await copyText("https://example.com/track/1")).toBe(true);
    expect(writeText).toHaveBeenCalledWith("https://example.com/track/1");
  });

  it("falls back to execCommand when navigator.clipboard is absent or rejects", async () => {
    const execCommand = mock(() => true);
    stubDocument(execCommand);

    stubGlobal("navigator", {});
    expect(await copyText("https://example.com/track/1")).toBe(true);

    stubGlobal("navigator", {
      clipboard: { writeText: () => Promise.reject(new Error("denied")) },
    });
    expect(await copyText("https://example.com/track/1")).toBe(true);
    expect(execCommand).toHaveBeenCalledTimes(2);
  });

  it("returns false when fallback copy fails or throws", async () => {
    stubGlobal("navigator", {});
    stubDocument(() => false);
    expect(await copyText("https://example.com/track/1")).toBe(false);

    stubDocument(() => {
      throw new Error("not supported");
    });
    expect(await copyText("https://example.com/track/1")).toBe(false);
  });
});
