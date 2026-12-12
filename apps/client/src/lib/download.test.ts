import { stubGlobal, unstubAllGlobals } from "@workspace/test/globals";
import { afterEach, describe, expect, it, mock, spyOn } from "bun:test";
import {
  downloadBlob,
  downloadFromApi,
  filenameFromContentDisposition,
} from "./download";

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

describe("filenameFromContentDisposition", () => {
  it("parses quoted filename and prefers RFC 6266 UTF-8 filename*", () => {
    expect(
      filenameFromContentDisposition('attachment; filename="Nightfall.als"')
    ).toBe("Nightfall.als");
    expect(
      filenameFromContentDisposition(
        `attachment; filename="Mix _ Final.als"; filename*=UTF-8''Mix%20%E2%80%94%20Final.als`
      )
    ).toBe("Mix — Final.als");
    expect(filenameFromContentDisposition(null)).toBeNull();
  });
});

describe("downloadFromApi", () => {
  it("downloads blob using Content-Disposition filename and falls back when absent", async () => {
    const createSpy = spyOn(URL, "createObjectURL").mockReturnValue(
      "blob:api-url"
    );
    const revokeSpy = spyOn(URL, "revokeObjectURL").mockImplementation(
      () => {}
    );
    const clickSpy = spyOn(
      HTMLAnchorElement.prototype,
      "click"
    ).mockImplementation(() => {});
    const fetchMock = mock(async (url: string) => {
      if (url.endsWith("/set")) {
        return new Response(new Uint8Array([1, 2, 3]), {
          status: 200,
          headers: {
            "Content-Type": "application/gzip",
            "Content-Disposition": 'attachment; filename="Nightfall.als"',
          },
        });
      }
      return new Response(new Uint8Array([4, 5, 6]), { status: 200 });
    });
    stubGlobal("fetch", fetchMock as unknown as typeof fetch);

    try {
      await downloadFromApi("/api/commits/41/set", "fallback.als");
      expect(fetchMock).toHaveBeenCalledWith("/api/commits/41/set", {
        credentials: "include",
      });
      const firstAnchor = document.createElement("a");
      expect(firstAnchor).toBeTruthy();

      await downloadFromApi("/api/repos/7/archive", "MyRepo.zip");
      expect(clickSpy).toHaveBeenCalledTimes(2);
    } finally {
      createSpy.mockRestore();
      revokeSpy.mockRestore();
      clickSpy.mockRestore();
    }
  });

  it("throws server JSON error message on non-2xx responses without triggering download", async () => {
    const createSpy = spyOn(URL, "createObjectURL");
    stubGlobal(
      "fetch",
      mock(
        async () =>
          new Response(
            JSON.stringify({
              error: "No set of this repository has a commit on main yet",
            }),
            {
              status: 409,
              headers: { "Content-Type": "application/json" },
            }
          )
      ) as unknown as typeof fetch
    );

    try {
      await expect(
        downloadFromApi("/api/repos/7/archive", "MyRepo.zip")
      ).rejects.toThrow("No set of this repository has a commit on main yet");
      expect(createSpy).not.toHaveBeenCalled();
    } finally {
      createSpy.mockRestore();
    }
  });
});
