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
    expect(hiddenMatch("tide", fields, showing("title"), true)).toBeNull();
    expect(
      hiddenMatch("harbour low", fields, showing("title", "artists"), true)
    ).toBeNull();
    expect(hiddenMatch("  ", fields, showing("title"), true)).toBeNull();
  });

  it("names the hidden fields that hold a word", () => {
    expect(hiddenMatch("gbxyz", fields, showing("title"), true)).toBe(
      "in ISRC"
    );
    expect(hiddenMatch("mara gbxyz", fields, showing("title"), true)).toBe(
      "in artists, ISRC"
    );
    expect(hiddenMatch("mara sidechain", fields, showing("title"), true)).toBe(
      "in artists"
    );
  });

  it("names no field for a word the row does not carry", () => {
    expect(hiddenMatch("sidechain", fields, showing("title"), true)).toBe(
      "match not shown"
    );
  });

  it("says nothing of such a word when other columns were searched too", () => {
    expect(hiddenMatch("mixing", fields, showing("title"), false)).toBeNull();
    expect(hiddenMatch("gbxyz", fields, showing("title"), false)).toBe(
      "in ISRC"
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
      serverRead
      columnVisibility={columnVisibility}
    >
      <Where />
    </TableSearchMatches>
  );

  it("explains a row by the query it answered, not the one being typed", () => {
    const answered = [row];
    const { rerender } = render(table("gbxyz", answered));
    expect(screen.getByText("in ISRC")).toBeTruthy();

    rerender(table("something else", answered));
    expect(screen.getByText("in ISRC")).toBeTruthy();

    rerender(table("something else", [row]));
    expect(screen.getByText("match not shown")).toBeTruthy();
  });

  it("says nothing about a match in a column that is on show", () => {
    render(table("gbxyz", [row], {}));
    expect(screen.getByText("on show")).toBeTruthy();
  });
});
