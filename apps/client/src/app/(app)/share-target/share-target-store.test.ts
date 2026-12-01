import { afterEach, describe, expect, it } from "bun:test";
import { stubGlobal, unstubAllGlobals } from "@workspace/test/globals";
import { SHARE_TARGET_CACHE, SHARE_TARGET_META_KEY } from "@/lib/sw-classify";
import { clearSharedPayload, readSharedPayload } from "./share-target-store";

function stubCacheStorage() {
  const stores = new Map<string, Map<string, Response>>();
  const getStore = (name: string) => {
    let map = stores.get(name);
    if (!map) {
      map = new Map();
      stores.set(name, map);
    }
    return map;
  };

  stubGlobal("caches", {
    open: async (name: string) => {
      const map = getStore(name);
      return {
        match: async (key: string) => map.get(key)?.clone(),
        put: async (key: string, res: Response) => {
          map.set(key, res);
        },
        keys: async () => [...map.keys()],
        delete: async (key: string) => map.delete(key),
      };
    },
  });

  return getStore;
}

afterEach(() => {
  unstubAllGlobals();
});

describe("share-target-store", () => {
  it("reads stashed files and metadata from Cache API and clears them", async () => {
    const getStore = stubCacheStorage();
    const store = getStore(SHARE_TARGET_CACHE);
    store.set(
      "/__share-target/file/0",
      new Response(new Uint8Array([1, 2, 3, 4]), {
        headers: { "Content-Type": "audio/wav" },
      })
    );
    store.set(
      SHARE_TARGET_META_KEY,
      new Response(
        JSON.stringify({
          title: "Rough bounce",
          text: "Check the chorus",
          url: "",
          files: [
            {
              key: "/__share-target/file/0",
              name: "rough-bounce.wav",
              type: "audio/wav",
              size: 4,
            },
          ],
        }),
        { headers: { "Content-Type": "application/json" } }
      )
    );

    const payload = await readSharedPayload();
    expect(payload?.title).toBe("Rough bounce");
    expect(payload?.text).toBe("Check the chorus");
    expect(payload?.files).toHaveLength(1);
    expect(payload?.files[0]?.name).toBe("rough-bounce.wav");
    expect(payload?.files[0]?.size).toBe(4);

    await clearSharedPayload();
    expect(await readSharedPayload()).toBeNull();
  });

  it("falls back to URL query parameters when Cache API is empty", async () => {
    stubCacheStorage();
    const payload = await readSharedPayload({
      title: "Idea",
      text: "Verse melody",
      url: "https://example.com",
    });
    expect(payload).toEqual({
      title: "Idea",
      text: "Verse melody",
      url: "https://example.com",
      files: [],
    });
  });
});
