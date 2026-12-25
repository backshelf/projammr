import { CommandRegistry } from "@/components/commands/provider";
import { SIDEBAR_COMMANDS } from "@/components/commands/sidebar";
import type { ActionContext } from "@/components/commands/types";
import { CommandKeys, useKeyedTitle } from "@/components/hotkeys/CommandKeys";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "bun:test";
import type { ReactNode } from "react";

const userAgent = navigator.userAgent;

function browserIs(agent: string) {
  Object.defineProperty(navigator, "userAgent", {
    configurable: true,
    value: agent,
  });
}

afterEach(() => {
  cleanup();
  browserIs(userAgent);
});

function Titled() {
  return (
    <button
      type="button"
      title={useKeyedTitle("Show sidebar", "toggle-sidebar")}
    >
      <CommandKeys id="toggle-sidebar" />
    </button>
  );
}

const inRegistry = (children: ReactNode, overrides = {}) => (
  <CommandRegistry
    commands={SIDEBAR_COMMANDS}
    context={{} as ActionContext}
    overrides={overrides}
  >
    {children}
  </CommandRegistry>
);

describe("a command's key beside its control", () => {
  it("is spelled for the computer it is on", () => {
    browserIs("Mozilla/5.0 (Windows NT 10.0; Win64; x64)");
    render(inRegistry(<Titled />));
    expect(screen.getByTitle("Show sidebar (Ctrl+B)")).toBeTruthy();
    cleanup();

    browserIs("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)");
    render(inRegistry(<Titled />));
    expect(screen.getByTitle("Show sidebar (⌘+B)")).toBeTruthy();
  });

  it("follows the viewer's own key, and is left out where nothing runs the command", () => {
    browserIs("Mozilla/5.0 (Windows NT 10.0; Win64; x64)");
    render(inRegistry(<Titled />, { "toggle-sidebar": ["mod+j"] }));
    expect(screen.getByTitle("Show sidebar (Ctrl+J)").textContent).toBe(
      "Ctrl+J"
    );
    cleanup();

    render(<Titled />);
    expect(screen.getByTitle("Show sidebar").textContent).toBe("");
  });
});
