import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "bun:test";
import {
  hiddenMatch,
  TableSearchMatches,
  useHiddenMatch,
  type SearchedField,
} from "./search-match";

afterEach(cleanup);

const fields: SearchedField[] = [
  { column: "title", label: "title", text: "Low Tide" },
  { column: "artists", label: "artists", text: "Mara, Harbour Band" },
  { column: "isrc", label: "ISRC", text: "GBXYZ2600001" },
];
const showing =
  (...columns: string[]) =>
  ({ column }: SearchedField) =>
    column !== undefined && columns.includes(column);

describe("hiddenMatch", () => {
  it("says nothing while every word is on show", () => {
    expect(hiddenMatch("tide", fields, showing("title"))).toBeNull();
    expect(
      hiddenMatch("harbour low", fields, showing("title", "artists"))
    ).toBeNull();
    expect(hiddenMatch("  ", fields, showing("title"))).toBeNull();
  });

  it("names the hidden field that holds a word, and the notes when none does", () => {
    expect(hiddenMatch("gbxyz", fields, showing("title"))).toBe("ISRC");
    expect(hiddenMatch("tide sidechain", fields, showing("title"))).toBe(
      "notes"
    );
    expect(hiddenMatch("mara sidechain", fields, showing("title"))).toBe(
      "artists, notes"
    );
  });
});

describe("TableSearchMatches", () => {
  type Row = { title: string; isrc: string };
  const row: Row = { title: "Low Tide", isrc: "GBXYZ2600001" };
  const fieldsOf = ({ title, isrc }: Row): SearchedField[] => [
    { column: "title", label: "title", text: title },
    { column: "isrc", label: "ISRC", text: isrc },
  ];
  const Where = () => <p>{useHiddenMatch(row) ?? "on show"}</p>;
  const table = (
    query: string,
    rows: Row[],
    columnVisibility: Record<string, boolean> = { isrc: false }
  ) => (
    <TableSearchMatches
      query={query}
      rows={rows}
      fieldsOf={fieldsOf}
      columnVisibility={columnVisibility}
    >
      <Where />
    </TableSearchMatches>
  );

  it("explains a row by the query it answered, not the one being typed", () => {
    const answered = [row];
    const { rerender } = render(table("gbxyz", answered));
    expect(screen.getByText("ISRC")).toBeTruthy();

    rerender(table("something else", answered));
    expect(screen.getByText("ISRC")).toBeTruthy();

    rerender(table("something else", [row]));
    expect(screen.getByText("notes")).toBeTruthy();
  });

  it("says nothing about a match in a column that is on show", () => {
    render(table("gbxyz", [row], {}));
    expect(screen.getByText("on show")).toBeTruthy();
  });
});
