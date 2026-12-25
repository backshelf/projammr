import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, mock } from "bun:test";

let stands = true;
let emailEnabled = false;
mock.module("@/lib/reset-token", () => ({
  resetTokenStands: async () => stands,
}));
mock.module("@/lib/server-data", () => ({
  cachedInstance: async () => ({
    emailEnabled,
    passwordMin: 12,
    passwordMax: 64,
  }),
}));

const { default: ResetPasswordPage } = await import("./page");

const visit = async (query: Record<string, string>) => {
  render(await ResetPasswordPage({ searchParams: Promise.resolve(query) }));
};
const hrefOf = (name: string | RegExp) =>
  screen.getByRole("link", { name }).getAttribute("href");

afterEach(() => {
  cleanup();
  stands = true;
  emailEnabled = false;
});

describe("/reset-password", () => {
  it("shows the form for a link that still works", async () => {
    await visit({ token: "good" });
    expect(screen.getByLabelText("New password")).toBeTruthy();
  });

  it("says a used link no longer works, with no form to fail", async () => {
    stands = false;
    await visit({ token: "used" });
    expect(screen.queryByLabelText("New password")).toBeNull();
    expect(screen.getByText("This link no longer works")).toBeTruthy();
    expect(hrefOf("Sign in")).toBe("/sign-in");
  });

  it("offers another link only where the instance can mail one", async () => {
    await visit({});
    expect(screen.queryByRole("link", { name: "Send a new link" })).toBeNull();
    expect(screen.getByText(/ask your instance admin/i)).toBeTruthy();
    cleanup();

    emailEnabled = true;
    await visit({ error: "INVALID_TOKEN", next: "/invite/abc" });
    expect(hrefOf("Send a new link")).toBe(
      "/forgot-password?next=%2Finvite%2Fabc"
    );
    expect(hrefOf("Sign in")).toBe("/sign-in?next=%2Finvite%2Fabc");
  });

  it("keeps the page to come back to on this origin", async () => {
    emailEnabled = true;
    await visit({ next: "https://evil.example" });
    expect(hrefOf("Send a new link")).toBe("/forgot-password");
  });
});
