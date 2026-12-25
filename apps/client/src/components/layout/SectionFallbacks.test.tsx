import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "bun:test";
import {
  ActivityFeedFallback,
  CommentSectionFallback,
  InventorySectionFallback,
  ProjectBodyFallback,
  TodayReadoutFallback,
  TrackLyricsFallback,
  WorkHeatmapFallback,
} from "./SectionFallbacks";

afterEach(cleanup);

const FOCUSABLE_SELECTOR =
  "a[href], button, input, select, textarea, [tabindex]:not([tabindex='-1'])";

describe("SectionFallbacks", () => {
  const cases = [
    {
      name: "CommentSectionFallback",
      slot: "comment-section-fallback",
      element: <CommentSectionFallback />,
    },
    {
      name: "CommentSectionFallback (primary with tabs)",
      slot: "comment-section-fallback",
      element: <CommentSectionFallback prominence="primary" withTabs />,
    },
    {
      name: "ActivityFeedFallback",
      slot: "activity-feed-fallback",
      element: <ActivityFeedFallback />,
    },
    {
      name: "InventorySectionFallback",
      slot: "inventory-section-fallback",
      element: <InventorySectionFallback />,
    },
    {
      name: "WorkHeatmapFallback",
      slot: "work-heatmap-fallback",
      element: <WorkHeatmapFallback />,
    },
    {
      name: "TrackLyricsFallback",
      slot: "track-lyrics-fallback",
      element: <TrackLyricsFallback />,
    },
    {
      name: "ProjectBodyFallback",
      slot: "project-body-fallback",
      element: <ProjectBodyFallback />,
    },
    {
      name: "TodayReadoutFallback",
      slot: "today-readout-fallback",
      element: <TodayReadoutFallback />,
    },
  ];

  for (const { name, slot, element } of cases) {
    it(`${name} renders aria-hidden with no focusable descendants`, () => {
      const { container } = render(element);
      const root = container.querySelector(`[data-slot="${slot}"]`);
      expect(root).not.toBeNull();
      expect(root?.getAttribute("aria-hidden")).toBe("true");
      expect(root?.querySelectorAll(FOCUSABLE_SELECTOR).length).toBe(0);
    });
  }
});
