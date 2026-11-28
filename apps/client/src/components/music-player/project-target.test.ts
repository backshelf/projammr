import { describe, expect, it, mock } from "bun:test";
import { effectiveSettings } from "@/lib/settings/effective";
import { createProjectTargetResolver } from "./project-target";

const settingsWith = (target: number) =>
  effectiveSettings({ "lab.normaliseTarget": target }, "v1");

describe("createProjectTargetResolver", () => {
  it("resolves a project's normalise target and deduplicates concurrent and repeated reads", async () => {
    const read = mock(async () => settingsWith(-20));
    const resolve = createProjectTargetResolver(read);

    const [a, b] = await Promise.all([resolve(7), resolve(7)]);
    expect(a).toBe(-20);
    expect(b).toBe(-20);
    expect(await resolve(7)).toBe(-20);
    await resolve(8);

    expect(read).toHaveBeenCalledTimes(2);
    expect(read).toHaveBeenNthCalledWith(1, 7);
    expect(read).toHaveBeenNthCalledWith(2, 8);
  });

  it("returns null on error or rejection without caching the failure", async () => {
    const read = mock(async () => settingsWith(-20));
    read.mockResolvedValueOnce({
      error: "Couldn't read your settings",
    } as never);
    read.mockRejectedValueOnce(new Error("offline"));
    const resolve = createProjectTargetResolver(read);

    expect(await resolve(7)).toBeNull();
    expect(await resolve(7)).toBeNull();
    expect(await resolve(7)).toBe(-20);
    expect(read).toHaveBeenCalledTimes(3);
  });
});
