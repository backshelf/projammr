import { InventorySearchProvider } from "@/components/inventory/inventory-search-context";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, mock } from "bun:test";
import type { ReactNode } from "react";

const router = {
  push: mock(),
  replace: mock(),
  refresh: mock(),
  prefetch: mock(),
};
let mockSearch = "sample=99&show=missing";

mock.module("next/navigation", () => ({
  useRouter: () => router,
  usePathname: () => "/project/1/samples",
  useSearchParams: () => new URLSearchParams(mockSearch),
}));

const { InventoryFilters } = await import("./InventoryFilters");

function Wrapper({ children }: { children: ReactNode }) {
  return <InventorySearchProvider>{children}</InventorySearchProvider>;
}

afterEach(() => {
  cleanup();
  router.replace.mockClear();
  mockSearch = "sample=99&show=missing";
});

describe("InventoryFilters", () => {
  it("replaces URL params with scroll: false when switching tabs and drops fallback/expand params", () => {
    render(
      <InventoryFilters
        tabs={{
          param: "show",
          active: "missing",
          fallback: "all",
          items: [
            { value: "all", label: "All" },
            { value: "missing", label: "Missing" },
            { value: "used", label: "Used" },
          ],
        }}
        searchPlaceholder="Filter samples"
        expandParam="sample"
      />,
      { wrapper: Wrapper }
    );

    fireEvent.click(screen.getByRole("tab", { name: "Used" }));
    expect(router.replace).toHaveBeenCalledWith(
      "/project/1/samples?show=used",
      { scroll: false }
    );

    router.replace.mockClear();
    fireEvent.click(screen.getByRole("tab", { name: "All" }));
    expect(router.replace).toHaveBeenCalledWith("/project/1/samples", {
      scroll: false,
    });
  });

  it("toggles the Library pill via router.replace with scroll: false and drops fallback", () => {
    render(
      <InventoryFilters
        tabs={{
          param: "show",
          active: "all",
          fallback: "all",
          items: [
            { value: "all", label: "All" },
            { value: "missing", label: "Missing" },
          ],
        }}
        library={{
          param: "library",
          on: false,
          fallback: false,
          label: "Library",
        }}
        searchPlaceholder="Filter samples"
        expandParam="sample"
      />,
      { wrapper: Wrapper }
    );

    const toggle = screen.getByRole("button", { name: "Library" });
    expect(toggle.getAttribute("aria-pressed")).toBe("false");

    fireEvent.click(toggle);
    expect(router.replace).toHaveBeenCalledWith(
      "/project/1/samples?show=missing&library=1",
      { scroll: false }
    );
  });
});
