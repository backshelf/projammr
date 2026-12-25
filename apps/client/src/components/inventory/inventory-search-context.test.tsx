import {
  GRAPH_SEARCH_DEBOUNCE_MS,
  InventorySearchProvider,
  useInventoryGraphQuery,
  useInventoryQuery,
  useInventorySearchInput,
} from "@/components/inventory/inventory-search-context";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, jest, test } from "bun:test";

afterEach(() => {
  jest.useRealTimers();
});

function SearchBox() {
  const { search, setSearch } = useInventorySearchInput();
  return (
    <input
      aria-label="Search"
      value={search}
      onChange={(e) => setSearch(e.target.value)}
    />
  );
}

function ListConsumer() {
  const query = useInventoryQuery();
  return <output data-testid="list-query">{query}</output>;
}

function GraphConsumer({ onRender }: { onRender?: (query: string) => void }) {
  const graphQuery = useInventoryGraphQuery();
  onRender?.(graphQuery);
  return <output data-testid="graph-query">{graphQuery}</output>;
}

describe("InventorySearchProvider", () => {
  test("updates input synchronously, normalizes deferred list query, and debounces graph query across rapid typing", () => {
    jest.useFakeTimers();
    const graphRenders: string[] = [];

    render(
      <InventorySearchProvider>
        <SearchBox />
        <ListConsumer />
        <GraphConsumer onRender={(q) => graphRenders.push(q)} />
      </InventorySearchProvider>
    );

    const input = screen.getByLabelText("Search") as HTMLInputElement;
    expect(graphRenders).toEqual([""]);

    fireEvent.change(input, { target: { value: "  Ki" } });
    expect(input.value).toBe("  Ki");
    expect(screen.getByTestId("list-query").textContent).toBe("ki");
    expect(screen.getByTestId("graph-query").textContent).toBe("");

    act(() => {
      jest.advanceTimersByTime(GRAPH_SEARCH_DEBOUNCE_MS - 50);
    });
    expect(screen.getByTestId("graph-query").textContent).toBe("");

    // Typing again resets the debounce timer; intermediate "ki" never fires.
    fireEvent.change(input, { target: { value: "  Kick  " } });
    expect(input.value).toBe("  Kick  ");
    expect(screen.getByTestId("list-query").textContent).toBe("kick");
    expect(screen.getByTestId("graph-query").textContent).toBe("");

    act(() => {
      jest.advanceTimersByTime(GRAPH_SEARCH_DEBOUNCE_MS - 1);
    });
    expect(screen.getByTestId("graph-query").textContent).toBe("");

    act(() => {
      jest.advanceTimersByTime(1);
    });
    expect(screen.getByTestId("graph-query").textContent).toBe("kick");
    // Graph consumer only rendered on initial mount and once after typing settled.
    expect(graphRenders).toEqual(["", "kick"]);
  });

  test("typing and clearing within the debounce window never triggers a graph query update", () => {
    jest.useFakeTimers();
    const graphRenders: string[] = [];

    render(
      <InventorySearchProvider>
        <SearchBox />
        <ListConsumer />
        <GraphConsumer onRender={(q) => graphRenders.push(q)} />
      </InventorySearchProvider>
    );

    const input = screen.getByLabelText("Search");
    fireEvent.change(input, { target: { value: "snare" } });
    act(() => {
      jest.advanceTimersByTime(GRAPH_SEARCH_DEBOUNCE_MS / 2);
    });
    fireEvent.change(input, { target: { value: "" } });
    act(() => {
      jest.advanceTimersByTime(GRAPH_SEARCH_DEBOUNCE_MS);
    });

    expect(screen.getByTestId("graph-query").textContent).toBe("");
    expect(graphRenders).toEqual([""]);
  });

  test("throws when hooks are called outside InventorySearchProvider", () => {
    function BadInput() {
      useInventorySearchInput();
      return null;
    }
    function BadQuery() {
      useInventoryQuery();
      return null;
    }
    function BadGraph() {
      useInventoryGraphQuery();
      return null;
    }

    expect(() => render(<BadInput />)).toThrow(
      "useInventorySearchInput requires an InventorySearchProvider"
    );
    expect(() => render(<BadQuery />)).toThrow(
      "useInventoryQuery requires an InventorySearchProvider"
    );
    expect(() => render(<BadGraph />)).toThrow(
      "useInventoryGraphQuery requires an InventorySearchProvider"
    );
  });
});
