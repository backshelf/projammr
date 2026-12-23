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
    const img = container.querySelector<HTMLImageElement>(
      '[data-slot="track-cell"] > img'
    );
    expect(img?.getAttribute("src")).toBe(tricky);
    expect(img?.getAttribute("loading")).toBe("lazy");
    expect(img?.getAttribute("decoding")).toBe("async");
    expect(img?.getAttribute("alt")).toBe("");
  });

  it("keeps the placeholder span when image is null and preserves wrapThumb", () => {
    const { container: empty } = render(
      <TrackCell image={null}>
        <span>Track B</span>
      </TrackCell>
    );
    expect(empty.querySelector('[data-slot="track-cell"] img')).toBeNull();
    expect(
      empty.querySelector('[data-slot="track-cell"] > span[aria-hidden="true"]')
    ).not.toBeNull();

    const { container: wrapped } = render(
      <TrackCell
        image="/media/cover.jpg?w=64"
        wrapThumb={(thumb) => <div data-testid="wrapped">{thumb}</div>}
      >
        <span>Track C</span>
      </TrackCell>
    );
    const wrappedImg = wrapped.querySelector('[data-testid="wrapped"] > img');
    expect(wrappedImg?.getAttribute("src")).toBe("/media/cover.jpg?w=64");
    expect(wrappedImg?.getAttribute("loading")).toBe("lazy");
    expect(wrappedImg?.getAttribute("decoding")).toBe("async");
  });
});
