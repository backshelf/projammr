import { describe, expect, it, beforeEach } from "bun:test";
import { setRailCollapsed, toggleRailCollapsed } from "./rail-state";

describe("rail-state", () => {
  beforeEach(() => {
    window.localStorage.clear();
    setRailCollapsed(false);
  });

  it("persists collapsed state to localStorage and toggles cleanly", () => {
    expect(window.localStorage.getItem("projammr.rail.collapsed")).toBe("0");
    toggleRailCollapsed();
    expect(window.localStorage.getItem("projammr.rail.collapsed")).toBe("1");
    toggleRailCollapsed();
    expect(window.localStorage.getItem("projammr.rail.collapsed")).toBe("0");
  });
});
