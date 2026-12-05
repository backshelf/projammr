import { stubGlobal, unstubAllGlobals } from "@workspace/test/globals";
import { afterEach, describe, expect, it, spyOn } from "bun:test";
import { downloadBlob } from "./download";

afterEach(() => {
  unstubAllGlobals();
});

describe("downloadBlob", () => {
  it("defers URL.revokeObjectURL instead of revoking synchronously after anchor click", () => {
    const createSpy = spyOn(URL, "createObjectURL").mockReturnValue(
      "blob:test-url"
    );
    const revokeSpy = spyOn(URL, "revokeObjectURL").mockImplementation(
      () => {}
    );
    const clickSpy = spyOn(
      HTMLAnchorElement.prototype,
      "click"
    ).mockImplementation(() => {});
    const timers: Array<{ fn: () => void; ms: number }> = [];
    const origSetTimeout = globalThis.setTimeout;

    stubGlobal("setTimeout", ((fn: () => void, ms?: number) => {
      timers.push({ fn, ms: ms ?? 0 });
      return 1 as unknown as ReturnType<typeof setTimeout>;
    }) as typeof setTimeout);

    try {
      downloadBlob(new Blob(["abc"], { type: "audio/flac" }), "bounce.flac");

      expect(createSpy).toHaveBeenCalledTimes(1);
      expect(clickSpy).toHaveBeenCalledTimes(1);
      expect(revokeSpy).not.toHaveBeenCalled();
      expect(timers.length).toBe(1);
      expect(timers[0]!.ms).toBeGreaterThan(0);

      timers[0]!.fn();
      expect(revokeSpy).toHaveBeenCalledWith("blob:test-url");
    } finally {
      stubGlobal("setTimeout", origSetTimeout);
      createSpy.mockRestore();
      revokeSpy.mockRestore();
      clickSpy.mockRestore();
    }
  });
});
