import { describe, expect, it, mock } from "bun:test";

const authedClient = await import("@workspace/api/lib/authed-client");
const post = mock<(...args: unknown[]) => Promise<{ id: number }>>(
  async () => ({ id: 1 })
);
mock.module("@workspace/api/lib/authed-client", () => ({
  ...authedClient,
  uploadMultipart: post,
}));
const { uploadAsset } = await import("./upload-client");

describe("uploadAsset", () => {
  it("sends the date the file was last changed, so an old bounce stays old", async () => {
    const lastModified = Date.UTC(2019, 4, 2);
    const file = new File(["a"], "Old idea.wav", { lastModified });
    await uploadAsset(file, 7);
    expect(post.mock.calls[0]?.slice(0, 3)).toEqual([
      "/api/assets/upload",
      file,
      { projectId: 7, localFileUpdatedAt: lastModified },
    ]);
  });
});
