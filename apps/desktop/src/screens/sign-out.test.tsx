import { afterEach, describe, expect, test } from "bun:test";
import { act, fireEvent, screen, waitFor } from "@testing-library/react";

import type { Auth, PushState } from "../ipc";
import { argsOf, base, mockApp, renderScreen, teardown } from "../test-support";
import { SignOut } from "./sign-out";

afterEach(teardown);

const host = "https://studio.projammr.example";
const signedInAuth: Auth = { state: "signed-in", host, pending: null };
const idlePush: PushState = {
  state: "idle",
  pending: 0,
  message: null,
  progress: null,
};

describe("SignOut", () => {
  test("displays connected host, impact bullets, and hides warning when no pushes are pending", () => {
    mockApp(base);
    renderScreen(<SignOut auth={signedInAuth} push={idlePush} />, "sign-out");

    expect(screen.getByRole("heading", { name: "Sign out" })).toBeTruthy();
    expect(screen.getByText(host)).toBeTruthy();
    expect(
      screen.getByText(
        "Background pushing stops for all tracked Ableton folders."
      )
    ).toBeTruthy();
    expect(
      screen.getByText(
        "This computer is removed from your account's machines on the instance."
      )
    ).toBeTruthy();
    expect(
      screen.getByText("The shared dit command-line tool is also signed out.")
    ).toBeTruthy();
    expect(screen.queryByRole("status")).toBeNull();
    expect(screen.getByRole("button", { name: "Cancel" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Sign out" })).toBeTruthy();
  });

  test("shows amber pending-push warning for singular, plural, and active pushing states", async () => {
    mockApp(base);
    renderScreen(
      <SignOut
        auth={signedInAuth}
        push={{ state: "waiting", pending: 1, message: null, progress: null }}
      />,
      "sign-out"
    );
    expect(screen.getByRole("status").textContent).toBe(
      "1 repo has changes waiting to push. Signing out stops background sync until you sign in again."
    );

    await teardown();
    mockApp(base);
    renderScreen(
      <SignOut
        auth={signedInAuth}
        push={{ state: "waiting", pending: 2, message: null, progress: null }}
      />,
      "sign-out"
    );
    expect(screen.getByRole("status").textContent).toBe(
      "2 repos have changes waiting to push. Signing out stops background sync until you sign in again."
    );

    await teardown();
    mockApp(base);
    renderScreen(
      <SignOut
        auth={signedInAuth}
        push={{
          state: "pushing",
          pending: 0,
          message: null,
          progress: { done: 0, total: 1 },
        }}
      />,
      "sign-out"
    );
    expect(screen.getByRole("status").textContent).toBe(
      "A push is in progress. Signing out stops background sync until you sign in again."
    );
  });

  test("invokes sign_out only on confirmation, disables actions while pending, and surfaces refusal errors", async () => {
    let resolveSignOut: () => void = () => undefined;
    const calls = mockApp(base, (command) => {
      if (command === "sign_out") {
        return new Promise<void>((resolve) => {
          resolveSignOut = resolve;
        });
      }
      return undefined;
    });
    renderScreen(<SignOut auth={signedInAuth} push={idlePush} />, "sign-out");

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(argsOf(calls, "sign_out")).toHaveLength(0);

    fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
    const signingOut = (await screen.findByRole("button", {
      name: "Signing out…",
    })) as HTMLButtonElement;
    expect(signingOut.disabled).toBe(true);
    expect(
      (screen.getByRole("button", { name: "Cancel" }) as HTMLButtonElement)
        .disabled
    ).toBe(true);
    expect(argsOf(calls, "sign_out")).toHaveLength(1);

    await act(async () => {
      resolveSignOut();
    });

    await teardown();
    mockApp(base, (command) => {
      if (command === "sign_out") throw "Can't reach the Keychain.";
    });
    renderScreen(<SignOut auth={signedInAuth} push={idlePush} />, "sign-out");

    fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
    await waitFor(() =>
      expect(screen.getByRole("alert").textContent).toBe(
        "Can't reach the Keychain."
      )
    );
  });
});
