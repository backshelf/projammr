import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { RAIL_COOKIE, readRailCookieFromDocument } from "./rail-cookie";
import {
  resetRailState,
  setRailCollapsed,
  toggleRailCollapsed,
} from "./rail-state";

type HappyWindow = { happyDOM: { setURL(url: string): void } };
const happyDOM = (window as unknown as HappyWindow).happyDOM;
const START_URL = window.location.href;

function clearRailCookie() {
  document.cookie = `${RAIL_COOKIE}=; path=/; max-age=0; samesite=lax`;
}

describe("rail-state", () => {
  beforeEach(() => {
    happyDOM.setURL("http://localhost/");
    window.localStorage.clear();
    clearRailCookie();
    resetRailState();
    setRailCollapsed(false);
  });

  afterEach(() => {
    clearRailCookie();
    happyDOM.setURL(START_URL);
  });

  it("persists collapsed state to localStorage and cookie and toggles cleanly", () => {
    expect(window.localStorage.getItem("projammr.rail.collapsed")).toBe("0");
    expect(readRailCookieFromDocument(document.cookie)).toBe(false);

    toggleRailCollapsed();
    expect(window.localStorage.getItem("projammr.rail.collapsed")).toBe("1");
    expect(readRailCookieFromDocument(document.cookie)).toBe(true);

    toggleRailCollapsed();
    expect(window.localStorage.getItem("projammr.rail.collapsed")).toBe("0");
    expect(readRailCookieFromDocument(document.cookie)).toBe(false);
  });

  it("reads an existing rail_collapsed=1 cookie before toggling on a cold start", () => {
    window.localStorage.clear();
    document.cookie = `${RAIL_COOKIE}=1; path=/; samesite=lax`;
    resetRailState();

    toggleRailCollapsed();
    expect(readRailCookieFromDocument(document.cookie)).toBe(false);
    expect(window.localStorage.getItem("projammr.rail.collapsed")).toBe("0");
  });
});
