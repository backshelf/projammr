import { describe, expect, it } from "bun:test";
import {
  resolveTouchIntent,
  timelineRatioFromClientX,
  timelineYRatioFromClientY,
} from "./use-timeline-scrub";

describe("use-timeline-scrub", () => {
  it("maps and clamps pointer coordinates to 0..1 and guards zero width", () => {
    const rectX = { left: 100, width: 200 };
    expect(timelineRatioFromClientX(50, rectX)).toBe(0);
    expect(timelineRatioFromClientX(200, rectX)).toBe(0.5);
    expect(timelineRatioFromClientX(400, rectX)).toBe(1);
    expect(timelineRatioFromClientX(50, { left: 0, width: 0 })).toBe(0);

    const rectY = { top: 20, height: 100 };
    expect(timelineYRatioFromClientY(20, rectY)).toBe(0);
    expect(timelineYRatioFromClientY(70, rectY)).toBe(0.5);
    expect(timelineYRatioFromClientY(150, rectY)).toBe(1);
  });

  it("yields vertical touch swipes to scroll, locks horizontal touch drags, and requires 3px for mouse", () => {
    expect(resolveTouchIntent(2, 12, "touch")).toBe("scroll");
    expect(resolveTouchIntent(12, 3, "touch")).toBe("scrub");
    expect(resolveTouchIntent(3, 3, "touch")).toBe("pending");

    expect(resolveTouchIntent(2, 0, "mouse")).toBe("pending");
    expect(resolveTouchIntent(5, 0, "mouse")).toBe("scrub");
  });
});
