import { describe, expect, it } from "bun:test";
import { signInState } from "./sign-in-state";

describe("signInState", () => {
  it("resolves first-account (even when closed), closed, and open instance states", () => {
    expect(signInState({ hasUsers: false, registration: "open" })).toEqual({
      kind: "first-account",
      hideRegister: false,
      defaultTab: "register",
    });
    expect(signInState({ hasUsers: false, registration: "closed" }).kind).toBe(
      "first-account"
    );
    expect(signInState({ hasUsers: true, registration: "closed" })).toEqual({
      kind: "closed",
      hideRegister: true,
      defaultTab: "login",
    });
    expect(signInState({ hasUsers: true, registration: "open" })).toEqual({
      kind: "open",
      hideRegister: false,
      defaultTab: "login",
    });
  });
});
