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

  it("renders topStrip above the shell without duplicating top safe-area padding", () => {
    const { container, getByTestId } = render(
      <CenteredPageShell
        title="Connect dit"
        topStrip={<div data-testid="top-strip">Back</div>}
      >
        <button type="button">Continue</button>
      </CenteredPageShell>
    );

    const outer = container.firstElementChild as HTMLElement;
    const strip = getByTestId("top-strip");
    const body = outer.children[1] as HTMLElement;

    expect(outer.className).toContain("flex-col");
    expect(outer.firstElementChild).toBe(strip);
    expect(body.className).toContain("pt-(--gutter)");
    expect(body.className).not.toContain("env(safe-area-inset-top)");
    expect(body.className).toContain("var(--dock,0px)");
  });
});
