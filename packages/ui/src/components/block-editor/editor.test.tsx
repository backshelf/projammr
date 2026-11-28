import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "bun:test";
import { BlockEditor } from "./index";
import { editorDomAttributes } from "./variants";

afterEach(cleanup);

describe("BlockEditor accessible names", () => {
  it("gives the textbox a default aria-label when omitted or blank", async () => {
    expect(editorDomAttributes()).toEqual({
      editor: { "aria-label": "Document editor" },
    });
    expect(editorDomAttributes("   ")).toEqual({
      editor: { "aria-label": "Document editor" },
    });

    render(<BlockEditor variant="document" />);
    const textbox = await screen.findByRole(
      "textbox",
      { name: "Document editor" },
      { timeout: 5000 }
    );
    expect(textbox.getAttribute("aria-label")).toBe("Document editor");
  });

  it("applies custom ariaLabel across plain and lyrics variants", async () => {
    render(<BlockEditor variant="plain" ariaLabel="Note editor" />);
    expect(
      (
        await screen.findByRole(
          "textbox",
          { name: "Note editor" },
          { timeout: 5000 }
        )
      ).getAttribute("aria-label")
    ).toBe("Note editor");

    cleanup();
    render(<BlockEditor variant="lyrics" ariaLabel="Lyrics editor" />);
    expect(
      (
        await screen.findByRole(
          "textbox",
          { name: "Lyrics editor" },
          { timeout: 5000 }
        )
      ).getAttribute("aria-label")
    ).toBe("Lyrics editor");
  });
});
