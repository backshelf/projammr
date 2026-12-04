import { cleanup, render, waitFor } from "@testing-library/react";
import { stubGlobal, unstubAllGlobals } from "@workspace/test/globals";
import { afterEach, describe, expect, it, mock } from "bun:test";
import { IMAGE_CACHE } from "@/lib/sw-classify";
import { ClearImageCache } from "./ClearImageCache";

afterEach(() => {
  cleanup();
  unstubAllGlobals();
});

describe("ClearImageCache", () => {
  it("deletes IMAGE_CACHE on mount when Cache Storage is available", async () => {
    const deleteCache = mock(async () => true);
    stubGlobal("caches", { delete: deleteCache });

    render(<ClearImageCache />);

    await waitFor(() => {
      expect(deleteCache).toHaveBeenCalledWith(IMAGE_CACHE);
    });
  });
});
