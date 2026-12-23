import { afterEach, describe, expect, it, mock } from "bun:test";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

const refresh = mock();

const navigation = await import("next/navigation");
mock.module("next/navigation", () => ({
  ...navigation,
  useRouter: () => ({ refresh }),
}));

const { ShareSignIn } = await import("./ShareSignIn");

afterEach(() => {
  cleanup();
  refresh.mockClear();
});

describe("ShareSignIn", () => {
  it("renders the inline guest name prompt without card tabs", async () => {
    render(<ShareSignIn />);

    expect(await screen.findByLabelText("Your name")).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "Start commenting" })
    ).toBeTruthy();
    expect(screen.queryByRole("tablist")).toBeNull();
    expect(screen.queryByLabelText("Email")).toBeNull();
  });

  it("toggles the member login form inline when requested", async () => {
    render(<ShareSignIn />);

    await screen.findByLabelText("Your name");

    const toggle = screen.getByRole("button", { name: "Sign in" });
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByLabelText("Email")).toBeNull();

    fireEvent.click(toggle);

    expect(await screen.findByLabelText("Email")).toBeTruthy();
    expect(screen.getByLabelText("Password")).toBeTruthy();
    const hideToggle = screen.getByRole("button", { name: "Hide sign in" });
    expect(hideToggle.getAttribute("aria-expanded")).toBe("true");

    fireEvent.click(hideToggle);

    expect(screen.queryByLabelText("Email")).toBeNull();
    expect(
      screen
        .getByRole("button", { name: "Sign in" })
        .getAttribute("aria-expanded")
    ).toBe("false");
  });
});
