import "./dom";
import { describe, expect, it } from "bun:test";
import {
  expectLabelInName,
  getAccessibleName,
  getVisibleText,
  normalizeLabelText,
} from "./label-in-name";

function el(html: string): Element {
  const host = document.createElement("div");
  host.innerHTML = html;
  return host.firstElementChild!;
}

describe("label-in-name", () => {
  it("normalizes whitespace and case", () => {
    expect(normalizeLabelText("  Download\n  with   Samples  ")).toBe(
      "download with samples"
    );
  });

  it("passes when visible text matches or prefixes sr-only context", () => {
    const plain = el(
      `<button type="button">Jump to section · Appearance</button>`
    );
    expect(getVisibleText(plain)).toBe("Jump to section · Appearance");
    expect(getAccessibleName(plain)).toBe("Jump to section · Appearance");
    expect(() => expectLabelInName(plain)).not.toThrow();

    const withSrOnly = el(
      `<button type="button">+ Add<span class="sr-only"> to Pop</span></button>`
    );
    expect(getVisibleText(withSrOnly)).toBe("+ Add");
    expect(getAccessibleName(withSrOnly)).toBe("+ Add to Pop");
    expect(() => expectLabelInName(withSrOnly)).not.toThrow();
  });

  it("passes when an explicit aria-label contains the contiguous visible text", () => {
    const button = el(
      `<button type="button" aria-label="Compare commit a1b2c3d4">Compare</button>`
    );
    expect(() => expectLabelInName(button)).not.toThrow();
  });

  it("fails when aria-label omits visible text", () => {
    const button = el(
      `<button type="button" aria-label="Change status">Set status</button>`
    );
    expect(() => expectLabelInName(button)).toThrow(/Label in Name violation/);
  });

  it("fails when aria-label splits visible text", () => {
    const link = el(
      `<a href="/archive" aria-label="Download commit a1b2c3d4 with samples">Download with samples</a>`
    );
    expect(() => expectLabelInName(link)).toThrow(/Label in Name violation/);
  });

  it("resolves aria-labelledby when present", () => {
    const host = document.createElement("div");
    host.innerHTML = `
      <span id="lbl">Save changes</span>
      <button type="button" aria-labelledby="lbl">Save</button>
    `;
    document.body.appendChild(host);
    try {
      const button = host.querySelector("button")!;
      expect(getAccessibleName(button)).toBe("Save changes");
      expect(() => expectLabelInName(button)).not.toThrow();
    } finally {
      host.remove();
    }
  });
});
