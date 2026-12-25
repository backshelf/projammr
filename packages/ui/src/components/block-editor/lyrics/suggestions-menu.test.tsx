import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, mock } from "bun:test";
import { LyricsSuggestionMenu, type LyricsSuggestion } from "./suggestions";

afterEach(cleanup);

describe("LyricsSuggestionMenu", () => {
  it("clamps width to viewport and height against --keyboard while preserving listbox focus ids", () => {
    const items: LyricsSuggestion[] = [
      {
        title: "silver",
        group: "Perfect",
        badge: "2",
        onItemClick: mock(),
      },
      {
        title: "river",
        group: "Perfect",
        badge: "2",
        onItemClick: mock(),
      },
    ];

    const { container } = render(
      <LyricsSuggestionMenu
        items={items}
        loadingState="loaded"
        selectedIndex={1}
        onItemClick={mock()}
        label="Rhymes"
      />
    );

    const surface = container.firstElementChild as HTMLElement;
    expect(surface.className).toContain("max-w-[min(18rem,calc(100vw-1rem))]");
    expect(surface.className).toContain(
      "max-h-[min(18rem,calc(100dvh-var(--keyboard,0px)-1rem))]"
    );
    expect(surface.className).toContain("overflow-y-auto");
    expect(surface.className).toContain("overscroll-contain");

    const listbox = screen.getByRole("listbox", { name: "Rhymes" });
    expect(listbox.id).toBe("bn-suggestion-menu");
    const options = screen.getAllByRole("option");
    expect(options[0]!.id).toBe("bn-suggestion-menu-item-0");
    expect(options[1]!.id).toBe("bn-suggestion-menu-item-1");
    expect(options[1]!.getAttribute("aria-selected")).toBe("true");
  });
});
