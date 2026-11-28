import { describe, expect, it } from "bun:test";
import {
  DEFAULT_FORMAT_PREFS,
  formattersFor,
} from "@workspace/ui/lib/formatters";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { SaveTimeline, type SaveTimelineEntry } from "./save-timeline";

const AS_OF = new Date(2026, 8, 23, 18, 0);

const entry = (
  id: number,
  at: Date,
  over: Partial<SaveTimelineEntry> = {}
): SaveTimelineEntry => ({
  id,
  fileUpdatedAt: at.toISOString(),
  machineName: null,
  source: "scan",
  chips: [],
  ...over,
});

const ENTRIES = [
  entry(3, new Date(2026, 8, 23, 14, 5), {
    machineName: "Studio Mac",
    source: "dit",
    chips: [{ kind: "tracks", label: "+1 track", sign: "add" }],
  }),
  entry(2, new Date(2026, 8, 22, 21, 40), { source: "backup" }),
  entry(1, new Date(2026, 8, 15, 9, 0), { source: "app" }),
];

const dayLabels = (html: string) =>
  [...html.matchAll(/pt-4 pb-1 text-ink-soft">([^<]+)</g)].map(
    (match) => match[1]
  );

describe("SaveTimeline", () => {
  it("groups saves by day, renders metadata/source flags/chips, marks selected saves, and renders empty on []", () => {
    expect(
      renderToStaticMarkup(
        <SaveTimeline entries={[]} hrefFor={() => "/"} asOf={AS_OF} />
      )
    ).toBe("");

    const html = renderToStaticMarkup(
      <SaveTimeline
        entries={ENTRIES}
        hrefFor={(e) => `/saves/${e.id}`}
        marked={new Set([2])}
        asOf={AS_OF}
      />
    );
    expect(dayLabels(html)).toEqual([
      "Today",
      "Yesterday",
      expect.stringMatching(/^Tue 15 Sept?$/),
    ]);
    expect(html).toContain('<a href="/saves/3"');
    expect(html).toContain("Studio Mac");
    expect(html).toContain(">dit<");
    expect(html).toContain("Backup");
    expect(html).toContain("+1 track");
    expect(html).toContain("Saved, nothing tracked changed");
    expect(html.match(/border-l-art/g)?.length).toBe(1);
  });

  it("renders links through a custom router Link component when supplied", () => {
    function RouterLink(props: {
      href: string;
      className?: string;
      children?: ReactNode;
    }) {
      return (
        <a data-router="" {...props}>
          {props.children}
        </a>
      );
    }
    const html = renderToStaticMarkup(
      <SaveTimeline
        entries={ENTRIES}
        hrefFor={(e) => `/saves/${e.id}`}
        link={RouterLink}
        asOf={AS_OF}
      />
    );
    expect(html.match(/data-router=""/g)?.length).toBe(3);
  });

  it("groups days and formats times in the supplied timeZone and viewer format", () => {
    const saves = [
      entry(2, new Date("2026-06-14T21:05:00+10:00")),
      entry(1, new Date("2026-06-14T08:30:00+10:00")),
    ];
    const renderZone = (timeZone: string, asOf = "2026-06-20T12:00:00+10:00") =>
      renderToStaticMarkup(
        <SaveTimeline
          entries={saves}
          hrefFor={() => "/"}
          asOf={new Date(asOf)}
          timeZone={timeZone}
        />
      );

    expect(dayLabels(renderZone("Etc/GMT-10"))).toEqual(["Sun 14 Jun"]);
    const west = renderZone("America/Los_Angeles");
    expect(dayLabels(west)).toEqual(["Sun 14 Jun", "Sat 13 Jun"]);
    expect(west).toContain("04:05");
    expect(west).toContain("15:30");

    const tokyoFormat = formattersFor(
      { ...DEFAULT_FORMAT_PREFS, clock: "12h" },
      "Asia/Tokyo"
    );
    const tokyo = renderToStaticMarkup(
      <SaveTimeline
        entries={[entry(1, new Date("2026-09-23T14:05:00Z"))]}
        hrefFor={() => "/"}
        asOf={new Date("2026-09-23T16:00:00Z")}
        format={tokyoFormat}
      />
    );
    expect(tokyo).toContain(">11:05 pm<");
    expect(tokyo).toContain(">Yesterday<");
  });
});
