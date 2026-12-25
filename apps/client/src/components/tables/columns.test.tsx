import { HIGH, LOW, scaleLevel } from "@/fields/priority-fixture";
import { cleanup, render } from "@testing-library/react";
import type { PriorityLevel } from "@workspace/api/api";
import { afterEach, describe, expect, it, mock } from "bun:test";
import type { ComponentProps, ReactNode } from "react";

mock.module("@/components/navigation/AppLink", () => ({
  AppLink: ({ children, ...props }: ComponentProps<"a">) => (
    <a {...props}>{children}</a>
  ),
}));

const { priorityColumn, relativeDateColumn, TitleCell } =
  await import("./columns");
const { createAppColumnHelper } = await import("./data-table-hook");
const { FormatProvider } =
  await import("@workspace/ui/components/format-provider");
const { DEFAULT_FORMAT_PREFS, defaultFormatters } =
  await import("@workspace/ui/lib/formatters");
const { SettingsProvider } = await import("@/lib/settings/provider");
const { effectiveSettings } = await import("@/lib/settings/effective");

afterEach(cleanup);

describe("TitleCell", () => {
  const row = { title: "Nocturne", cover: "/cover.jpg" };
  const config = {
    href: () => "/track/1",
    image: (r: typeof row) => r.cover,
    trailing: () => <button type="button">Play</button>,
  };

  it("holds the thumb and title in one link while keeping the trailing control outside it", () => {
    const { container, getByText } = render(
      <TitleCell row={row} config={config}>
        {row.title}
      </TitleCell>
    );

    const link = container.querySelector("a");
    expect(link?.getAttribute("href")).toBe("/track/1");
    expect(link?.textContent).toBe("Nocturne");
    expect(link?.querySelector('[data-slot="track-cell"]')).not.toBeNull();
    expect(link?.querySelector('[title="Nocturne"]')).not.toBeNull();
    expect(link?.contains(getByText("Play"))).toBe(false);
  });

  it("hides the thumb when tables.thumbnails is off", () => {
    const { container } = render(
      <SettingsProvider
        initial={effectiveSettings({ "tables.thumbnails": false }, "v1")}
      >
        <TitleCell row={row} config={config}>
          {row.title}
        </TitleCell>
      </SettingsProvider>
    );

    expect(container.querySelector('[data-slot="track-cell"]')).toBeNull();
    expect(container.querySelector("a")?.textContent).toBe("Nocturne");
  });
});

type Row = { at: string | null };

describe("relativeDateColumn", () => {
  const column = relativeDateColumn(createAppColumnHelper<Row>(), {
    id: "at",
    header: "At",
    value: (row) => row.at,
  });
  const cell = column.cell as (info: { getValue: () => unknown }) => ReactNode;

  it("renders relative text with an absolute title, or a dash when null", () => {
    const at = new Date(Date.now() - 3 * 86_400_000).toISOString();
    const { container } = render(<>{cell({ getValue: () => at })}</>);

    const time = container.querySelector("time");
    expect(time?.textContent).toBe("3 days ago");
    expect(time?.getAttribute("title")).toBe(defaultFormatters().dateTime(at));

    cleanup();
    const empty = render(<>{cell({ getValue: () => null })}</>);
    expect(empty.container.textContent).toBe("—");
    expect(empty.container.querySelector("time")).toBeNull();
  });

  it("respects FormatProvider relative wording and tables.dateColumns=absolute", () => {
    const at = new Date(Date.now() - 3 * 86_400_000).toISOString();
    const short = render(
      <FormatProvider
        prefs={{ ...DEFAULT_FORMAT_PREFS, relativeWording: "short" }}
        zone="UTC"
        renderedAt={0}
      >
        {cell({ getValue: () => at })}
      </FormatProvider>
    );
    expect(short.container.querySelector("time")?.textContent).toBe("3d");

    cleanup();
    const absolute = render(
      <SettingsProvider
        initial={effectiveSettings({ "tables.dateColumns": "absolute" }, "v1")}
      >
        {cell({ getValue: () => at })}
      </SettingsProvider>
    );
    expect(absolute.container.querySelector("time")).toBeNull();
    expect(absolute.container.textContent).toBe(
      defaultFormatters().dateTime(at)
    );
  });
});

describe("priorityColumn", () => {
  type LevelRow = { priority: PriorityLevel };
  const column = priorityColumn(
    createAppColumnHelper<LevelRow>()
  ) as unknown as {
    accessorFn: (row: LevelRow) => unknown;
    sortFn: (a: { original: LevelRow }, b: { original: LevelRow }) => number;
    cell: (info: { row: { original: LevelRow } }) => ReactNode;
  };

  it("renders retired levels with their colour and exposes the level name for clipboard copy/paste", () => {
    const gone = { priority: scaleLevel(99, "Retired", 7) };
    const { container } = render(
      <>{column.cell({ row: { original: gone } })}</>
    );
    const chip = container.querySelector<HTMLElement>(
      '[data-slot="status-chip"]'
    );
    expect(chip?.textContent).toBe("Retired");
    expect(chip?.style.getPropertyValue("--status")).toBe(gone.priority.colour);
    expect(column.accessorFn({ priority: HIGH })).toBe("High");
  });

  it("orders rows by rank, not alphabetically by name", () => {
    expect(
      column.sortFn(
        { original: { priority: LOW } },
        { original: { priority: HIGH } }
      )
    ).toBeLessThan(0);
    expect(
      column.sortFn(
        { original: { priority: HIGH } },
        { original: { priority: LOW } }
      )
    ).toBeGreaterThan(0);
  });

  it("gives priority enough default width to avoid clipping the header", () => {
    expect(
      (column as unknown as { size?: number }).size
    ).toBeGreaterThanOrEqual(116);
  });
});
