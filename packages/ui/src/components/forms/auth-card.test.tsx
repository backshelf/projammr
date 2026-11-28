import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, spyOn } from "bun:test";
import { MotionProvider } from "../motion-provider";
import { AuthCard } from "./auth-card";
import { AuthCardRegister, AuthCardSignIn } from "./auth-card-tabs";

afterEach(cleanup);

const renderCard = (ui: React.ReactElement) =>
  render(ui, { wrapper: MotionProvider });

const tabNames = () =>
  screen.queryAllByRole("tab").map((tab) => tab.textContent);

describe("AuthCard", () => {
  it("renders tabs in child order (including standalone exports), skips falsy children, and hides tab bar for a single child", () => {
    renderCard(
      <AuthCard>
        <AuthCard.Register />
        <AuthCard.SignIn />
        <AuthCard.Guest />
      </AuthCard>
    );
    expect(tabNames()).toEqual(["Register", "Sign in", "Guest"]);
    expect(
      screen.getByRole("tab", { name: "Register" }).getAttribute("data-active")
    ).not.toBeNull();
    cleanup();

    renderCard(
      <AuthCard>
        <AuthCardSignIn />
        <AuthCardRegister />
      </AuthCard>
    );
    expect(tabNames()).toEqual(["Sign in", "Register"]);
    cleanup();

    renderCard(
      <AuthCard>
        <AuthCard.SignIn />
        {false}
      </AuthCard>
    );
    expect(screen.queryByRole("tablist")).toBeNull();
    expect(screen.getByRole("button", { name: "Sign in" })).not.toBeNull();
  });

  it("derives heading from offered tabs unless explicit title/description are provided", () => {
    renderCard(
      <AuthCard>
        <AuthCard.SignIn />
        <AuthCard.Register />
      </AuthCard>
    );
    expect(screen.getByRole("heading").textContent).toBe(
      "Sign in or create an account"
    );
    cleanup();

    renderCard(
      <AuthCard
        title="Create the first account"
        description="This account will administer the instance."
      >
        <AuthCard.Register />
      </AuthCard>
    );
    expect(
      screen.getByRole("heading", { name: "Create the first account" })
    ).not.toBeNull();
    expect(
      screen.getByText("This account will administer the instance.")
    ).not.toBeNull();
  });

  it("renders password recovery as either a link or an admin-contact message", () => {
    renderCard(
      <AuthCard>
        <AuthCard.SignIn
          recovery={{ kind: "link", href: "/forgot-password" }}
        />
      </AuthCard>
    );
    expect(
      screen
        .getByRole("link", { name: "Forgot password?" })
        .getAttribute("href")
    ).toBe("/forgot-password");
    cleanup();

    renderCard(
      <AuthCard>
        <AuthCard.SignIn
          recovery={{
            kind: "message",
            text: "Ask your instance admin for a reset link.",
          }}
        />
      </AuthCard>
    );
    expect(screen.queryByRole("link", { name: /forgot password/i })).toBeNull();
    expect(
      screen.getByText("Ask your instance admin for a reset link.")
    ).not.toBeNull();
  });

  it("locks email read-only only when defaultEmail is supplied", () => {
    renderCard(
      <AuthCard>
        <AuthCard.Register defaultEmail="ada@example.com" lockEmail />
      </AuthCard>
    );
    const locked = screen.getByLabelText("Email") as HTMLInputElement;
    expect(locked.value).toBe("ada@example.com");
    expect(locked.readOnly).toBe(true);
    cleanup();

    renderCard(
      <AuthCard>
        <AuthCard.SignIn lockEmail />
      </AuthCard>
    );
    expect((screen.getByLabelText("Email") as HTMLInputElement).readOnly).toBe(
      false
    );
  });

  it("enforces the supplied password rule on registration submit", async () => {
    renderCard(
      <AuthCard>
        <AuthCard.Register
          passwordRule={{ passwordMin: 12, passwordMax: 64 }}
        />
      </AuthCard>
    );
    expect(screen.getByText("At least 12 characters")).not.toBeNull();

    fireEvent.change(screen.getByLabelText("Name"), {
      target: { value: "Rule Test" },
    });
    fireEvent.change(screen.getByLabelText("Email"), {
      target: { value: "rule@example.com" },
    });
    fireEvent.change(screen.getByLabelText("Password"), {
      target: { value: "elevenchars" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Create account" }));

    expect(
      await screen.findByText("Password must be at least 12 characters long")
    ).not.toBeNull();
  });

  it("throws for stray, empty, or duplicate tab children", () => {
    const error = spyOn(console, "error").mockImplementation(() => {});
    try {
      expect(() =>
        renderCard(
          <AuthCard>
            <AuthCard.SignIn />
            <div>stray</div>
          </AuthCard>
        )
      ).toThrow(/AuthCard\.Guest, AuthCard\.SignIn or AuthCard\.Register/);
      expect(() => renderCard(<AuthCard>{null}</AuthCard>)).toThrow(
        /at least one/
      );
      expect(() =>
        renderCard(
          <AuthCard>
            <AuthCard.SignIn />
            <AuthCard.SignIn />
          </AuthCard>
        )
      ).toThrow(/at most once/);
    } finally {
      error.mockRestore();
    }
  });
});
