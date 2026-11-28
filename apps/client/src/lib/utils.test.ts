import { describe, expect, it } from "bun:test";

import { createBreadcrumbs, imageUrl } from "./utils";

describe("imageUrl", () => {
  it("routes stored paths through the media proxy with optional width", () => {
    expect(imageUrl("./static/images/a.jpg")).toBe("/media/images/a.jpg");
    expect(imageUrl("./static/images/a.jpg", 64)).toBe(
      "/media/images/a.jpg?w=64"
    );
    expect(imageUrl("images/a.jpg", 256)).toBe("/media/images/a.jpg?w=256");
  });

  it("leaves absolute/inline URLs untouched and returns empty for absent paths", () => {
    expect(imageUrl("https://cdn.example/a.jpg", 256)).toBe(
      "https://cdn.example/a.jpg"
    );
    expect(imageUrl("blob:abc", 64)).toBe("blob:abc");
    expect(imageUrl(null, 64)).toBe("");
    expect(imageUrl(undefined)).toBe("");
  });
});

describe("createBreadcrumbs", () => {
  const project = { id: 1, name: "My Project" };

  it("links a raw session's track crumb to the track's own page instead of the session's", () => {
    // Regression: a session with an assigned track but no track segment in
    // its own URL used to lose its session crumb entirely, with the track's
    // title mislabeling the session's URL instead.
    const track = { id: 7, title: "My Track" };
    const session = { id: 9, name: "session.als" };

    expect(createBreadcrumbs(project, { track, session })).toEqual([
      { label: "My Project", href: "/project/1" },
      { label: "My Track", href: "/project/1/track/7" },
      { label: "session.als", href: "/project/1/track/7/session/9" },
    ]);
  });

  it("nests parent segments in each descendant crumb and omits absent parents", () => {
    const collection = { id: 5, title: "My Collection" };
    const track = { id: 7, title: "My Track" };
    const session = { id: 9, name: "session.als" };

    expect(createBreadcrumbs(project, { collection, track, session })).toEqual([
      { label: "My Project", href: "/project/1" },
      { label: "My Collection", href: "/project/1/collection/5" },
      { label: "My Track", href: "/project/1/collection/5/track/7" },
      {
        label: "session.als",
        href: "/project/1/collection/5/track/7/session/9",
      },
    ]);
    expect(createBreadcrumbs(project, { session })).toEqual([
      { label: "My Project", href: "/project/1" },
      { label: "session.als", href: "/project/1/session/9" },
    ]);
  });
});
