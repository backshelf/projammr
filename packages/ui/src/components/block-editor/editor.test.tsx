import { cleanup, render, renderHook, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, mock, spyOn } from "bun:test";
import { BlockEditor } from "./index";
import { useBlockDocument } from "./use-document";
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

describe("useBlockDocument", () => {
  it("invokes onDocumentDirty lazily without JSON.stringify and keeps onChange functional", () => {
    const onDocumentDirty = mock();
    const { result } = renderHook(() => useBlockDocument({ onDocumentDirty }));

    const blocks = [{ type: "paragraph", content: "hello" }];
    let documentReads = 0;
    const editor = {
      get document() {
        documentReads += 1;
        return blocks;
      },
    };

    const stringifySpy = spyOn(JSON, "stringify");
    try {
      result.current.onDocumentChange(editor);
      expect(onDocumentDirty).toHaveBeenCalledTimes(1);
      expect(documentReads).toBe(0);
      expect(stringifySpy).not.toHaveBeenCalled();

      const readBlocks = onDocumentDirty.mock.calls[0]![0] as () => unknown[];
      expect(readBlocks()).toBe(blocks);
      expect(documentReads).toBe(1);
    } finally {
      stringifySpy.mockRestore();
    }

    const onChange = mock();
    const { result: withOnChange } = renderHook(() =>
      useBlockDocument({ onChange })
    );
    withOnChange.current.onDocumentChange({ document: blocks });
    expect(onChange).toHaveBeenCalledWith(JSON.stringify(blocks));
  });
});
