import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, spyOn } from "bun:test";
import { ExportNoteDialog } from "./ExportNoteDialog";

const line = (type: "paragraph" | "section", text: string) =>
  ({ type, content: [{ type: "text", text, styles: {} }] }) as never;

afterEach(cleanup);

describe("ExportNoteDialog", () => {
  it("downloads and prints the lyrics, without section names when asked", async () => {
    const files: Blob[] = [];
    const names: string[] = [];
    const createUrl = spyOn(URL, "createObjectURL").mockImplementation(
      (file) => {
        files.push(file as Blob);
        return "blob:note";
      }
    );
    const click = spyOn(
      HTMLAnchorElement.prototype,
      "click"
    ).mockImplementation(function (this: HTMLAnchorElement) {
      names.push(this.download);
    });

    try {
      render(
        <ExportNoteDialog
          open
          onOpenChange={() => {}}
          title={"Who? What: Halogen/Night"}
          blocks={[
            line("section", "Verse 1"),
            line("paragraph", "Halogen in the hallway"),
          ]}
          lyricsMode
        />
      );
      const download = screen.getByRole("button", { name: "Download .txt" });
      const sheet = document.querySelector("[data-print-sheet]")!;

      fireEvent.click(download);
      expect(await files[0]!.text()).toBe("Verse 1\nHalogen in the hallway");
      expect(names[0]).toBe("Who What Halogen Night.txt");
      expect(sheet.textContent).toContain("Verse 1");

      fireEvent.click(
        screen.getByRole("switch", { name: "Include section names" })
      );
      fireEvent.click(download);
      expect(await files[1]!.text()).toBe("Halogen in the hallway");
      expect(sheet.textContent).toBe("Halogen in the hallway");
    } finally {
      createUrl.mockRestore();
      click.mockRestore();
    }
  });
});
