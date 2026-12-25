import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { InventoryWeb as Web } from "@/lib/inventory-web";
import { afterEach, beforeEach, expect, mock, test } from "bun:test";
import {
  InventorySearchProvider,
  useInventorySearchInput,
} from "./inventory-search-context";

mock.module("./InventoryConstellation", () => ({
  InventoryConstellation: () => <div data-testid="web" />,
}));

const { InventoryWeb } = await import("./InventoryWeb");

const webOf = (sets: number): Web => ({
  web: {
    key: "web",
    nodes: [
      ...Array.from({ length: sets }, (_, n) => ({
        id: `set-${n}`,
        label: `Set ${n}`,
        shape: "circle" as const,
        size: 2,
        x: n,
        y: 0,
      })),
      { id: "echo", label: "Echo", shape: "square", size: 3, x: 0, y: 1 },
    ],
    edges: [],
  } as unknown as Web["web"],
  stock: [],
  omittedItems: 0,
});

function SearchBox() {
  const { search, setSearch } = useInventorySearchInput();
  return (
    <input
      aria-label="Search"
      value={search}
      onChange={(event) => setSearch(event.target.value)}
    />
  );
}

const renderWeb = async (sets: number, open = false) =>
  render(
    <InventorySearchProvider>
      <SearchBox />
      {await InventoryWeb({
        layout: async () => webOf(sets),
        label: "1 device across 6 sets",
        stock: false,
        toggleHref: "?stock=1",
        open,
        mapKey: {
          item: "device",
          caption: "Sets joined to the devices they use.",
          note: "A thicker line: on more of its set tracks.",
        },
      })}
    </InventorySearchProvider>
  );

const fold = () => screen.getByRole("button", { name: /MAP/ });
const unfolded = () => fold().getAttribute("aria-expanded") === "true";
const type = (value: string) =>
  fireEvent.change(screen.getByLabelText("Search"), { target: { value } });

const forget = () => {
  document.cookie = "inventory_map=; path=/; max-age=0";
};
// A cookie needs an address to belong to.
const happyDOM = (
  window as unknown as { happyDOM: { setURL(url: string): void } }
).happyDOM;
const START_URL = window.location.href;
beforeEach(() => {
  happyDOM.setURL("http://localhost/");
  forget();
});
afterEach(() => {
  cleanup();
  forget();
  happyDOM.setURL(START_URL);
});

test("folds the map at any size, explains it, and keeps the choice", async () => {
  await renderWeb(6);
  expect(unfolded()).toBe(false);
  expect(screen.queryByTestId("web")).toBeNull();

  fireEvent.click(fold());
  expect(screen.getByTestId("web")).toBeTruthy();
  expect(screen.getByText("Sets joined to the devices they use.")).toBeTruthy();
  expect(document.cookie).toContain("inventory_map=1");

  fireEvent.click(fold());
  expect(document.cookie).toContain("inventory_map=0");
});

test("folds out of the way of a search, and comes back when it is cleared", async () => {
  await renderWeb(6, true);
  expect(unfolded()).toBe(true);

  type("echo");
  expect(unfolded()).toBe(false);
  fireEvent.click(fold());
  expect(unfolded()).toBe(true);
  expect(document.cookie).not.toContain("inventory_map");

  type("");
  expect(unfolded()).toBe(true);
  type("echo");
  expect(unfolded()).toBe(false);
});

test("draws no map for a single set", async () => {
  await renderWeb(1, true);
  expect(screen.queryByRole("button", { name: /MAP/ })).toBeNull();
  expect(screen.queryByTestId("web")).toBeNull();
});
