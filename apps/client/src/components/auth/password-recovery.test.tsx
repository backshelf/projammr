import { cleanup, render, screen } from "@testing-library/react";
import { DOCS } from "@workspace/ui/lib/site";
import { afterEach, describe, expect, it } from "bun:test";
import { passwordRecovery } from "./password-recovery";

afterEach(cleanup);

describe("passwordRecovery", () => {
  it("offers a mailed link that comes back to the page being signed in for", () => {
    expect(passwordRecovery({ emailEnabled: true })).toEqual({
      kind: "link",
      href: "/forgot-password",
    });
    expect(passwordRecovery({ emailEnabled: true }, "/share/tok")).toEqual({
      kind: "link",
      href: "/forgot-password?next=%2Fshare%2Ftok",
    });
  });

  it("tells the only admin how to make a link where none can be mailed", () => {
    const recovery = passwordRecovery({ emailEnabled: false });
    if (recovery?.kind !== "message") throw new Error("expected a message");
    render(<p>{recovery.text}</p>);
    expect(screen.getByText(/ask your instance admin/i)).toBeTruthy();
    expect(
      screen
        .getByRole("link", { name: /make one on the server/ })
        .getAttribute("href")
    ).toBe(DOCS.resetLink);
  });

  it("offers nothing when the instance could not be read", () => {
    expect(passwordRecovery(undefined)).toBeUndefined();
  });
});
