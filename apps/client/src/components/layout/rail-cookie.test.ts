import { describe, expect, it } from "bun:test";
import {
  RAIL_COOKIE,
  railCollapsedFromCookie,
  railCookie,
  readRailCookieFromDocument,
} from "./rail-cookie";

describe("rail-cookie", () => {
  it("parses server cookie values strictly", () => {
    expect(railCollapsedFromCookie("1")).toBe(true);
    expect(railCollapsedFromCookie("0")).toBe(false);
    expect(railCollapsedFromCookie(undefined)).toBe(false);
    expect(railCollapsedFromCookie("")).toBe(false);
    expect(railCollapsedFromCookie("true")).toBe(false);
  });

  it("formats a persistent lax cookie at path /", () => {
    expect(railCookie(true)).toBe(
      `${RAIL_COOKIE}=1; path=/; max-age=31536000; samesite=lax`
    );
    expect(railCookie(false)).toBe(
      `${RAIL_COOKIE}=0; path=/; max-age=31536000; samesite=lax`
    );
  });

  it("reads rail_collapsed from document.cookie without matching substrings", () => {
    expect(readRailCookieFromDocument("")).toBeNull();
    expect(readRailCookieFromDocument("sidebar_state=true")).toBeNull();
    expect(readRailCookieFromDocument("other_rail_collapsed=1")).toBeNull();
    expect(readRailCookieFromDocument("rail_collapsed=invalid")).toBeNull();
    expect(
      readRailCookieFromDocument("sidebar_state=true; rail_collapsed=1")
    ).toBe(true);
    expect(
      readRailCookieFromDocument("rail_collapsed=0; sidebar_state=true")
    ).toBe(false);
  });
});
