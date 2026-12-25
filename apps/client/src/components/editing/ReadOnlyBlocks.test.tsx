import { cleanup, render, screen } from "@testing-library/react";
import { parseInitialValue } from "@workspace/ui/lib/block-document";
import { afterEach, describe, expect, it } from "bun:test";
import { ReadOnlyBlocks } from "./ReadOnlyBlocks";

afterEach(cleanup);

describe("ReadOnlyBlocks", () => {
  it("normalizes soft breaks into separate paragraphs in lyrics mode and preserves styles", () => {
    const { container } = render(
      <ReadOnlyBlocks
        lyricsMode
        blocks={parseInitialValue([
          {
            type: "section",
            content: [{ type: "text", text: "Verse 1", styles: {} }],
          },
          {
            type: "paragraph",
            content: [
              { type: "text", text: "First line\nSecond ", styles: {} },
              { type: "text", text: "bright", styles: { bold: true } },
              { type: "text", text: " line", styles: {} },
            ],
          },
        ])}
      />
    );

    const section = container.querySelector('[data-content-type="section"]');
    expect(section?.textContent).toBe("Verse 1");

    const paragraphs = Array.from(container.querySelectorAll("p"));
    expect(paragraphs.map((p) => p.textContent)).toEqual([
      "First line",
      "Second bright line",
    ]);
    expect(screen.getByText("bright").tagName).toBe("STRONG");
  });

  it("keeps soft breaks in a single paragraph outside lyrics mode", () => {
    const { container } = render(
      <ReadOnlyBlocks
        blocks={[
          {
            type: "paragraph",
            content: [{ type: "text", text: "Line one\nLine two", styles: {} }],
          },
        ]}
      />
    );

    const paragraphs = container.querySelectorAll("p");
    expect(paragraphs).toHaveLength(1);
    expect(paragraphs[0]?.textContent).toBe("Line one\nLine two");
  });

  it("renders safe links and strips unsafe hrefs", () => {
    render(
      <ReadOnlyBlocks
        blocks={[
          {
            type: "paragraph",
            content: [
              {
                type: "link",
                href: "https://example.com",
                content: [{ type: "text", text: "Reference", styles: {} }],
              },
              {
                type: "link",
                href: "javascript:alert(1)",
                content: [{ type: "text", text: "Blocked", styles: {} }],
              },
            ],
          },
        ]}
      />
    );

    const link = screen.getByRole("link", { name: "Reference" });
    expect(link.getAttribute("href")).toBe("https://example.com");
    expect(screen.getByText("Blocked").closest("a")).toBeNull();
  });
});
