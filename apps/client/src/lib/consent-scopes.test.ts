import { describe, expect, it } from "bun:test";

import { consentChoices, grantedScope } from "./consent-scopes";

describe("consent-scopes", () => {
  it("separates fixed required scopes from optional ones (including offline_access and unknown scopes)", () => {
    expect(consentChoices("read write offline_access admin")).toEqual({
      fixed: ["read"],
      optional: ["write", "offline_access", "admin"],
    });
  });

  it("retains fixed scopes and only the optional scopes the user kept ticked", () => {
    expect(grantedScope("read write", new Set())).toBe("read");
    expect(
      grantedScope(
        "read write offline_access",
        new Set(["write", "offline_access"])
      )
    ).toBe("read write offline_access");
    expect(grantedScope("read write offline_access", new Set(["write"]))).toBe(
      "read write"
    );
  });
});
