import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, jest, mock, test } from "bun:test";
import type { ConstellationData } from "@workspace/ui/lib/constellation";

const highlights: string[] = [];

function MockConstellation({ highlight }: { highlight?: string }) {
  highlights.push(highlight ?? "");
  return <div data-testid="constellation" data-highlight={highlight ?? ""} />;
}

mock.module("next/dynamic", () => ({
  default: () => MockConstellation,
}));

const {
  GRAPH_SEARCH_DEBOUNCE_MS,
  InventorySearchProvider,
  useInventorySearchInput,
} = await import("./inventory-search-context");
const { InventoryConstellation } = await import("./InventoryConstellation");

const DATA: ConstellationData = {
  key: "test",
  nodes: [],
  edges: [],
};

function SearchBox() {
  const { search, setSearch } = useInventorySearchInput();
  return (
    <input
      aria-label="Search inventory"
      value={search}
      onChange={(e) => setSearch(e.target.value)}
    />
  );
}

afterEach(() => {
  jest.useRealTimers();
  highlights.length = 0;
});

describe("InventoryConstellation", () => {
  test("debounces highlight updates so rapid typing triggers a single Constellation highlight after input settles", () => {
    jest.useFakeTimers();

    render(
      <InventorySearchProvider>
        <SearchBox />
        <InventoryConstellation data={DATA} label="Test web" />
      </InventorySearchProvider>
    );

    const input = screen.getByLabelText("Search inventory");
    expect(highlights).toEqual([""]);

    for (const next of ["k", "ki", "kic", "kick"]) {
      fireEvent.change(input, { target: { value: next } });
      act(() => {
        jest.advanceTimersByTime(50);
      });
    }

    // Still debouncing: none of the intermediate keystrokes reached Constellation.
    expect(highlights).toEqual([""]);
    expect(
      screen.getByTestId("constellation").getAttribute("data-highlight")
    ).toBe("");

    act(() => {
      jest.advanceTimersByTime(GRAPH_SEARCH_DEBOUNCE_MS);
    });

    expect(highlights).toEqual(["", "kick"]);
    expect(
      screen.getByTestId("constellation").getAttribute("data-highlight")
    ).toBe("kick");
  });
});
