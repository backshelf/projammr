import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "bun:test";
import { CenteredPageShell } from "./CenteredPageShell";

afterEach(cleanup);

describe("CenteredPageShell", () => {
  it("reserves dock and safe-area bottom clearance so fixed bottom chrome never covers actions", () => {
    const { container } = render(
      <CenteredPageShell title="Offline" body="Reconnect to continue.">
        <button type="button">Retry</button>
      </CenteredPageShell>
    );

    const shell = container.firstElementChild as HTMLElement;
    expect(shell.className).toContain("var(--dock,0px)");
    expect(shell.className).toContain("env(safe-area-inset-bottom)");
    expect(shell.className).toContain("var(--keyboard,0px)");
  });
});
