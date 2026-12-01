import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "bun:test";
import { OpenInDawButton } from "./OpenInDawButton";

afterEach(cleanup);

describe("OpenInDawButton", () => {
  it("opens the session through a link when a machine holds the set", () => {
    render(<OpenInDawButton sessionId={9} holder={{ name: "studio" }} />);
    const button = screen.getByRole("button", {
      name: "Open in DAW",
    }) as HTMLButtonElement;
    expect(button.disabled).toBe(false);
    fireEvent.click(button);
    expect(window.location.href).toContain("projammr://session/9");
  });

  it("includes an encoded ?branch= query parameter for non-default branches", () => {
    render(
      <OpenInDawButton
        sessionId={9}
        holder={{ name: "studio" }}
        branch="alt mix"
      />
    );
    fireEvent.click(screen.getByRole("button", { name: "Open in DAW" }));
    expect(window.location.href).toContain(
      "projammr://session/9?branch=alt%20mix"
    );
  });

  it("is aria-disabled when no machine holds the set so keyboard focus reaches its tooltip", () => {
    render(<OpenInDawButton sessionId={9} holder={null} />);
    const button = screen.getByRole("button", {
      name: "Open in DAW",
    }) as HTMLButtonElement;
    expect(button.disabled).toBe(false);
    expect(button.getAttribute("aria-disabled")).toBe("true");
  });

  it("renders nothing on coarse touch pointers where desktop deep-links cannot run", () => {
    const orig = window.matchMedia;
    window.matchMedia = ((query: string) => ({
      matches: query.includes("coarse"),
      media: query,
      addEventListener() {},
      removeEventListener() {},
    })) as unknown as typeof window.matchMedia;
    try {
      const { container } = render(
        <OpenInDawButton sessionId={9} holder={{ name: "studio" }} />
      );
      expect(container.innerHTML).toBe("");
    } finally {
      window.matchMedia = orig;
    }
  });
});
