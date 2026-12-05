import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "bun:test";
import { artVarsFromAccent, cssUrl } from "@workspace/ui/lib/art";
import { TrackCell } from "./table";

afterEach(cleanup);

describe("cssUrl and TrackCell", () => {
  it("quotes and escapes spaces, parentheses, quotes, backslashes, and strips control characters", () => {
    const tricky = '/media/my "cover" (v2)\\art\n.png';
    const expected = 'url("/media/my \\"cover\\" (v2)\\\\art.png")';
    expect(cssUrl(tricky)).toBe(expected);
    expect(artVarsFromAccent(120, 0.1, tricky)["--art-image"]).toBe(expected);

    const { container } = render(
      <TrackCell image={tricky}>
        <span>Track A</span>
      </TrackCell>
    );
    const thumb = container.querySelector<HTMLElement>(
      '[data-slot="track-cell"] > span'
    );
    expect(thumb?.style.getPropertyValue("--thumb")).toBe(expected);
  });
});
