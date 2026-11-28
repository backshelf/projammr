import { isSidebarPathActive } from "@/components/sidebar/SidebarNavLink";
import { distinctArtwork } from "@/lib/art";
import { describe, expect, it } from "bun:test";

describe("isSidebarPathActive", () => {
  it("matches exact paths ignoring query/hash/trailing slash and rejects partial prefixes", () => {
    expect(isSidebarPathActive("/project/7", "/project/7")).toBe(true);
    expect(isSidebarPathActive("/project/7/", "/project/7")).toBe(true);
    expect(
      isSidebarPathActive(
        "/settings/project/7/assets",
        "/settings/project/7/assets#repos"
      )
    ).toBe(true);
    expect(
      isSidebarPathActive("/project/7/track/1", "/project/7/track/1?v=2")
    ).toBe(true);

    expect(isSidebarPathActive(null, "/project/7")).toBe(false);
    expect(isSidebarPathActive("/project/7/track/1", "/project/7")).toBe(false);
    expect(
      isSidebarPathActive("/project/7/track/12", "/project/7/track/1")
    ).toBe(false);
  });
});

describe("distinctArtwork", () => {
  const art = {
    assetPath: "covers/ep.jpg",
    accentHue: 200,
    accentChroma: 0.14,
  };

  it("drops artwork that only repeats the parent's fallback image", () => {
    expect(distinctArtwork(art, "covers/ep.jpg")).toBeNull();
    expect(distinctArtwork(art, "covers/project.jpg")).toEqual(art);
    expect(distinctArtwork(art, null)).toEqual(art);
    expect(distinctArtwork(null, "covers/project.jpg")).toBeNull();
  });
});
