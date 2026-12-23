import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "bun:test";
import { artVarsFromAccent, cssUrl } from "@workspace/ui/lib/art";
import {
  Meter,
  Table,
  TableHead,
  TableHeader,
  TableRow,
  TrackCell,
} from "./table";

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

describe("Meter accessibility defaults", () => {
  it("falls back to aria-label='Progress' when no label props are provided", () => {
    render(<Meter value={42} />);
    const bar = screen.getByRole("progressbar", { name: "Progress" });
    expect(bar.getAttribute("aria-valuenow")).toBe("42");
  });

  it("uses caller-supplied aria-label and omits default when aria-labelledby is set", () => {
    const { unmount } = render(
      <Meter value={70} showValue aria-label="Uploading track.wav" />
    );
    expect(
      screen.getByRole("progressbar", { name: "Uploading track.wav" })
    ).toBeTruthy();
    unmount();

    render(
      <div>
        <span id="meter-heading">Storage usage</span>
        <Meter value={50} aria-labelledby="meter-heading" />
      </div>
    );
    const bar = screen.getByRole("progressbar", { name: "Storage usage" });
    expect(bar.hasAttribute("aria-label")).toBe(false);
  });
});

describe("TableHead aria-sort mapping", () => {
  it("maps sort prop values to aria-sort and leaves unsortable headers unset", () => {
    render(
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead sort="asc">Asc</TableHead>
            <TableHead sort="desc">Desc</TableHead>
            <TableHead sort={false}>None</TableHead>
            <TableHead>Plain</TableHead>
          </TableRow>
        </TableHeader>
      </Table>
    );

    expect(
      screen
        .getByRole("columnheader", { name: "Asc" })
        .getAttribute("aria-sort")
    ).toBe("ascending");
    expect(
      screen
        .getByRole("columnheader", { name: "Desc" })
        .getAttribute("aria-sort")
    ).toBe("descending");
    expect(
      screen
        .getByRole("columnheader", { name: "None" })
        .getAttribute("aria-sort")
    ).toBe("none");
    expect(
      screen
        .getByRole("columnheader", { name: "Plain" })
        .hasAttribute("aria-sort")
    ).toBe(false);
  });
});
