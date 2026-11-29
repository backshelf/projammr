import { Heatmap } from "@workspace/ui/components/heatmap";
import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "bun:test";

afterEach(cleanup);

const days = [{ day: "2026-03-05", saves: 2, sessions: 0 }];
const from = new Date("2026-03-04T00:00:00Z");
const to = new Date("2026-03-09T00:00:00Z");

describe("Heatmap", () => {
  const initials = (container: HTMLElement) =>
    [
      ...container.querySelectorAll(
        ".grid-rows-7.w-4 > span, .w-4.grid-rows-7 > span"
      ),
    ].map((span) => span.textContent);

  it("shifts weekday labels and leading pad cells according to weekStart", () => {
    const sun = render(<Heatmap days={days} from={from} to={to} />);
    expect(initials(sun.container)).toEqual(["", "M", "", "W", "", "F", ""]);
    expect(sun.container.querySelectorAll("i:not([title])")).toHaveLength(3);
    sun.unmount();

    const mon = render(
      <Heatmap days={days} from={from} to={to} weekStart={1} />
    );
    expect(initials(mon.container)).toEqual(["", "T", "", "T", "", "S", ""]);
    expect(mon.container.querySelectorAll("i:not([title])")).toHaveLength(2);
  });

  it("renders strip layout with exact dated cells, levels, and no padding or headers", () => {
    const { container } = render(
      <Heatmap days={days} from={from} to={to} layout="strip" />
    );

    const cells = Array.from(container.querySelectorAll("i"));
    expect(cells.map((c) => c.getAttribute("title"))).toEqual([
      "2026-03-04: 0 saves",
      "2026-03-05: 2 saves",
      "2026-03-06: 0 saves",
      "2026-03-07: 0 saves",
      "2026-03-08: 0 saves",
    ]);
    expect(cells.map((c) => c.style.getPropertyValue("--level"))).toEqual([
      "0",
      "2",
      "0",
      "0",
      "0",
    ]);
    // Strip omits month/weekday labels and renders only the density glyphs
    expect(container.textContent).toBe("·×···");
  });

  it("renders interactive day buttons with aria-pressed and invokes onSelectDay", () => {
    const picked: string[] = [];
    const { container } = render(
      <Heatmap
        days={days}
        from={from}
        to={to}
        layout="strip"
        selectedDay="2026-03-05"
        onSelectDay={(day) => picked.push(day)}
      />
    );

    const buttons = container.querySelectorAll("button");
    expect(buttons).toHaveLength(5);
    expect(buttons[1]?.getAttribute("aria-pressed")).toBe("true");
    expect(buttons[0]?.getAttribute("aria-pressed")).toBe("false");
    buttons[3]?.click();
    expect(picked).toEqual(["2026-03-07"]);
  });
});
