import { describe, expect, it } from "bun:test";

import { normalizeBasePath, siteHref, stripBasePath } from "./urls";

describe("urls", () => {
  it("normalizeBasePath normalizes empty/root and ensures a single leading slash with no trailing slash", () => {
    expect(normalizeBasePath("")).toBe("");
    expect(normalizeBasePath("/")).toBe("");
    expect(normalizeBasePath("///")).toBe("");
    expect(normalizeBasePath("/projammr")).toBe("/projammr");
    expect(normalizeBasePath("/projammr/")).toBe("/projammr");
    expect(normalizeBasePath("projammr/")).toBe("/projammr");
    expect(normalizeBasePath("/nested/site/")).toBe("/nested/site");
  });

  it("siteHref prefixes root-relative paths idempotently without mangling boundary matches or external/relative URLs", () => {
    expect(siteHref("/", "/projammr")).toBe("/projammr/");
    expect(siteHref("/dit/#download", "/projammr")).toBe(
      "/projammr/dit/#download"
    );
    expect(siteHref("/docs/guide/?tab=1", "/projammr/")).toBe(
      "/projammr/docs/guide/?tab=1"
    );
    expect(siteHref("/projammr/dit/", "/projammr")).toBe("/projammr/dit/");
    expect(siteHref("/projammr#plans", "/projammr")).toBe("/projammr#plans");
    expect(siteHref("/projammr-docs/", "/projammr")).toBe(
      "/projammr/projammr-docs/"
    );
    expect(siteHref("https://github.com/backshelf/projammr", "/projammr")).toBe(
      "https://github.com/backshelf/projammr"
    );
    expect(siteHref("//cdn.example.com/app.js", "/projammr")).toBe(
      "//cdn.example.com/app.js"
    );
    expect(siteHref("mailto:hello@example.com", "/projammr")).toBe(
      "mailto:hello@example.com"
    );
    expect(siteHref("#plans", "/projammr")).toBe("#plans");
    expect(siteHref("./sibling/", "/projammr")).toBe("./sibling/");
    expect(siteHref("/dit/", "/")).toBe("/dit/");
  });

  it("stripBasePath removes matching base prefix and leaves other paths untouched", () => {
    expect(stripBasePath("/projammr", "/projammr")).toBe("/");
    expect(stripBasePath("/projammr/dit/", "/projammr/")).toBe("/dit/");
    expect(stripBasePath("/projammr#plans", "/projammr")).toBe("/#plans");
    expect(stripBasePath("/projammr?q=1", "/projammr")).toBe("/?q=1");
    expect(stripBasePath("/dit/", "/projammr")).toBe("/dit/");
    expect(stripBasePath("/projammr-other/", "/projammr")).toBe(
      "/projammr-other/"
    );
    expect(stripBasePath("/dit/", "/")).toBe("/dit/");
  });
});
