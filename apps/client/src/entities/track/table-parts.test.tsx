import { renderHook } from "@testing-library/react";
import type { ListTrack } from "@workspace/api/api";
import { describe, expect, it, mock } from "bun:test";

import { tableCsv, type CsvColumn } from "@/components/tables/csv-export";
import type { ChoiceFilterConfig } from "@/components/tables/generic-table-types";

mock.module("server-only", () => ({}));
mock.module("next/navigation", () => ({
  useRouter: () => ({ refresh: mock(), push: mock() }),
  usePathname: () => "/",
  useParams: () => ({}),
  useSearchParams: () => new URLSearchParams(),
}));

const { trackTable } = await import("./table");

const collections = [
  { id: 1, title: "Night EP", archivedAt: null },
  { id: 2, title: "Old LP (archived)", archivedAt: "2026-09-01T00:00:00Z" },
];

const partsOf = (
  rows: Partial<ListTrack>[],
  scope: Parameters<typeof trackTable.useParts>[0]["scope"],
  canEdit = true
) =>
  renderHook(() =>
    trackTable.useParts({
      projectId: 7,
      canEdit,
      embedded: scope.collectionId != null,
      statuses: [],
      projectLabels: [],
      priorityLevels: [],
      relationTypes: [],
      customFields: [],
      facets: {},
      rows: rows as ListTrack[],
      scope,
    })
  ).result.current;

describe("the collections a tracks table offers", () => {
  const parts = () => partsOf([], { collections });

  it("adds only to live ones", () => {
    expect(parts().bulkCollections?.map(({ title }) => title)).toEqual([
      "Night EP",
    ]);
  });

  it("keeps an archived one's name for a filter that already holds it", () => {
    const filter = parts().filterColumns?.find(
      ({ param }) => param === "collection"
    ) as ChoiceFilterConfig;
    expect(filter.options).toEqual([
      { value: "1", label: "Night EP", retired: false },
      { value: "2", label: "Old LP (archived)", retired: true },
    ]);
  });
});

describe("a collection's # column", () => {
  const hidden = (trackNumber: number | null, canEdit: boolean) =>
    partsOf(
      [{ id: 1, trackNumber }],
      { collectionId: 3, collections: [] },
      canEdit
    ).initiallyHiddenColumns?.includes("trackNumber");

  it("is kept for an editor, who drags the tracks by it", () => {
    expect(hidden(null, true)).toBe(false);
  });

  it("is hidden from a viewer when it would be blank", () => {
    expect(hidden(null, false)).toBe(true);
    expect(hidden(4, false)).toBe(false);
  });
});

describe("a tracks table's CSV", () => {
  it("writes the key and tempo heard in the audio when the track has none", () => {
    const { columns } = partsOf([], { collections });
    const shown = ["bpm", "title", "key"].map((id) => {
      const def = columns.find((column) => column.id === id)!;
      return { id, columnDef: def, accessorFn: Reflect.get(def, "accessorFn") };
    }) as CsvColumn<ListTrack>[];
    const csv = tableCsv(shown, [
      { title: "Heard", detectedKey: "F minor", detectedBpm: 123 },
      {
        title: "Set",
        key: "A Major",
        detectedKey: "F minor",
        bpm: 98,
        detectedBpm: 196,
      },
    ] as unknown as ListTrack[]);
    expect(csv.replace("\uFEFF", "").trim().split("\r\n")).toEqual([
      "BPM,Title,Key",
      "123,Heard,F minor",
      "98,Set,A Major",
    ]);
  });
});
