import { afterEach, describe, expect, test } from "bun:test";
import { fireEvent, screen, waitFor } from "@testing-library/react";

import type { Auth } from "../ipc";
import { argsOf, base, mockApp, renderScreen, teardown } from "../test-support";
import { SignIn } from "./sign-in";

afterEach(teardown);

const host = "https://projammr.example";
const auth = (changes: Partial<Auth>): Auth => ({
  state: "signed-out",
  host: null,
  pending: null,
  ...changes,
});

describe("SignIn", () => {
  test("submits trimmed or blank host, surfaces refusal errors, and handles revoked/keychain-locked states", async () => {
    const calls = mockApp(base);
    renderScreen(<SignIn auth={auth({})} />);

    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    await waitFor(() =>
      expect(argsOf(calls, "sign_in")).toEqual([{ host: null }])
    );
    fireEvent.change(screen.getByLabelText("Instance"), {
      target: { value: ` ${host} ` },
    });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    await waitFor(() =>
      expect(argsOf(calls, "sign_in")).toEqual([{ host: null }, { host }])
    );

    await teardown();
    mockApp(base, (command) => {
      if (command === "sign_in")
        throw `${host} uses a certificate this computer doesn't trust.`;
    });
    renderScreen(<SignIn auth={auth({ state: "revoked", host })} />);
    expect((screen.getByLabelText("Instance") as HTMLInputElement).value).toBe(
      host
    );
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    expect((await screen.findByRole("alert")).textContent).toContain(
      "certificate this computer doesn't trust"
    );

    await teardown();
    mockApp(base);
    renderScreen(<SignIn auth={auth({ state: "keychain-locked" })} />);
    expect(
      screen.getByText("dit can't read its sign-in from the Keychain.")
    ).toBeTruthy();

    await teardown();
    mockApp(base);
    renderScreen(
      <SignIn auth={auth({ state: "keychain-locked" })} platform="windows" />,
      "home",
      "windows"
    );
    expect(
      screen.getByText(
        "dit can't read its sign-in from Windows Credential Manager."
      )
    ).toBeTruthy();

    await teardown();
    mockApp(base);
    renderScreen(
      <SignIn auth={auth({ state: "keychain-locked" })} platform="linux" />,
      "home",
      "linux"
    );
    expect(
      screen.getByText("dit can't read its sign-in from the system keyring.")
    ).toBeTruthy();
  });

  test("handles device-code signing-in state (copy, reopen, cancel) and limits menu to Quit", async () => {
    const calls = mockApp(base);
    let copied = "";
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        writeText: async (text: string) => {
          copied = text;
        },
      },
    });
    renderScreen(
      <SignIn
        auth={auth({
          state: "signing-in",
          host,
          pending: { userCode: "WDJB-MJHT", verificationUri: `${host}/device` },
        })}
      />
    );

    const codeText = screen.getByText("WDJB-MJHT");
    expect(codeText).toBeTruthy();
    const codeParagraph = codeText.closest("p");
    expect(codeParagraph?.hasAttribute("aria-label")).toBe(false);
    expect(codeParagraph?.textContent).toBe("Code: WDJB-MJHT");
    expect(screen.queryByLabelText("Instance")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Copy code" }));
    await waitFor(() => expect(copied).toBe("WDJB-MJHT"));
    await waitFor(() => {
      const liveRegion = screen
        .getAllByRole("status")
        .find((el) => el.getAttribute("aria-live") === "polite");
      expect(liveRegion?.textContent).toBe("Code copied to clipboard.");
    });
    fireEvent.click(screen.getByRole("button", { name: "Open again" }));
    await waitFor(() => expect(argsOf(calls, "sign_in")).toEqual([{ host }]));
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() =>
      expect(argsOf(calls, "cancel_sign_in")).toHaveLength(1)
    );

    fireEvent.click(screen.getByRole("button", { name: "Menu" }));
    expect(await screen.findByRole("menuitem", { name: /^Quit/ })).toBeTruthy();
    expect(screen.queryByRole("menuitem", { name: "Settings" })).toBeNull();
  });

  test("does not falsely confirm Copied when clipboard API is missing or writeText rejects", async () => {
    mockApp(base);
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: undefined,
    });
    renderScreen(
      <SignIn
        auth={auth({
          state: "signing-in",
          host,
          pending: { userCode: "WDJB-MJHT", verificationUri: `${host}/device` },
        })}
      />
    );

    fireEvent.click(screen.getByRole("button", { name: "Copy code" }));
    expect((await screen.findByRole("alert")).textContent).toContain(
      "clipboard"
    );
    expect(screen.queryByRole("button", { name: "Copied" })).toBeNull();

    await teardown();
    mockApp(base);
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        writeText: async () => {
          throw new Error("Clipboard permission denied");
        },
      },
    });
    renderScreen(
      <SignIn
        auth={auth({
          state: "signing-in",
          host,
          pending: { userCode: "WDJB-MJHT", verificationUri: `${host}/device` },
        })}
      />
    );

    fireEvent.click(screen.getByRole("button", { name: "Copy code" }));
    expect((await screen.findByRole("alert")).textContent).toBe(
      "Clipboard permission denied"
    );
    expect(screen.queryByRole("button", { name: "Copied" })).toBeNull();
  });
});
