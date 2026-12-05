import type { Instance } from "@workspace/api/api";
import { PAPER_DARK } from "@workspace/ui/lib/brand-colours";
import { afterEach, describe, expect, it, mock } from "bun:test";
import { invalidateCachedInstance, readCachedInstance } from "./instance-cache";

function fakeInstance(name: string): Instance {
  return {
    brand: {
      name,
      themeColour: PAPER_DARK,
    },
    emailEnabled: true,
    selfDeletion: true,
    registration: "open",
    hasUsers: true,
  } as unknown as Instance;
}

afterEach(() => {
  invalidateCachedInstance();
});

describe("readCachedInstance & invalidateCachedInstance", () => {
  it("serves cached instance within TTL, refreshes after TTL, and clears immediately on invalidateCachedInstance", async () => {
    let clock = 1_000;
    const now = () => clock;
    let call = 0;
    const fetcher = mock(async () => fakeInstance(`Studio ${++call}`));

    const first = await readCachedInstance(fetcher, { now });
    const second = await readCachedInstance(fetcher, { now });
    expect(first).toEqual(second);
    expect(fetcher).toHaveBeenCalledTimes(1);

    // Invalidating drops the cached snapshot immediately before TTL expiry.
    invalidateCachedInstance();
    const third = await readCachedInstance(fetcher, { now });
    expect((third as Instance).brand.name).toBe("Studio 2");
    expect(fetcher).toHaveBeenCalledTimes(2);

    // Advancing past the 15s TTL refreshes again.
    clock += 16_000;
    const fourth = await readCachedInstance(fetcher, { now });
    expect((fourth as Instance).brand.name).toBe("Studio 3");
    expect(fetcher).toHaveBeenCalledTimes(3);
  });

  it("prevents an in-flight read started before invalidation from repopulating stale data", async () => {
    let resolveStale!: (value: Instance) => void;
    const stalePromise = new Promise<Instance>((resolve) => {
      resolveStale = resolve;
    });
    const staleFetcher = mock(() => stalePromise);
    const freshFetcher = mock(async () => fakeInstance("Fresh Brand"));

    const inFlight = readCachedInstance(staleFetcher);
    invalidateCachedInstance();

    resolveStale(fakeInstance("Stale Brand"));
    await inFlight;

    const afterInvalidation = await readCachedInstance(freshFetcher);
    expect((afterInvalidation as Instance).brand.name).toBe("Fresh Brand");
    expect(freshFetcher).toHaveBeenCalledTimes(1);
  });
});
