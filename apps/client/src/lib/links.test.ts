import { describe, expect, test } from "bun:test";
import { linkKeys, normaliseUrl, removeLinkAt, replaceLinkAt } from "./links";

const a = { name: "A", url: "https://a.test" };
const b = { name: "B", url: "https://same.test" };
const c = { name: "C", url: "https://same.test" };
const links = [a, b, c];

describe("links", () => {
  test("replaces and removes by index even when multiple entries share a URL", () => {
    const edited = { name: "C2", url: "https://c.test" };
    expect(replaceLinkAt(links, 2, edited)).toEqual([a, b, edited]);
    expect(removeLinkAt(links, 1)).toEqual([a, c]);
    expect(removeLinkAt(links, 7)).toEqual(links);
  });

  test("assigns unique, stable keys even when links share a URL", () => {
    const keys = linkKeys(links);
    expect(new Set(keys).size).toBe(links.length);
    expect(linkKeys(links)).toEqual(keys);
  });

  test("normaliseUrl prefixes https:// when no scheme is given and keeps http/https intact", () => {
    expect(normaliseUrl(" example.com/x ")).toBe("https://example.com/x");
    expect(normaliseUrl("http://a.test")).toBe("http://a.test");
    expect(normaliseUrl("https://a.test")).toBe("https://a.test");
  });
});
