import { MotionProvider } from "@workspace/ui/components/motion-provider";
import {
  ResponsivePicker,
  ResponsivePickerContent,
  ResponsivePickerItem,
  ResponsivePickerList,
  ResponsivePickerSearch,
  ResponsivePickerTrigger,
  type ResponsivePickerOption,
} from "@workspace/ui/components/responsive-picker";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, mock } from "bun:test";

const OPTIONS: ResponsivePickerOption[] = [
  { value: "mixing", label: "Mixing" },
  { value: "mastering", label: "Mastering" },
  { value: "done", label: "Done", description: "Ready for release" },
];

function setViewportWidth(width: number) {
  Object.defineProperty(window, "innerWidth", {
    configurable: true,
    writable: true,
    value: width,
  });
}

const originalWidth = window.innerWidth;

beforeEach(() => setViewportWidth(1024));
afterEach(() => {
  cleanup();
  setViewportWidth(originalWidth);
});

describe("ResponsivePicker", () => {
  it("opens a desktop Popover, selects an option, and closes with a single onOpenChange(false)", async () => {
    const onSelect = mock<(value: string) => void>();
    const onOpenChange = mock<(open: boolean) => void>();
    render(
      <ResponsivePicker
        title="Status"
        options={OPTIONS}
        value="mixing"
        onSelect={onSelect}
        onOpenChange={onOpenChange}
        trigger={<button type="button">Pick status</button>}
      />,
      { wrapper: MotionProvider }
    );

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Pick status" }));
    });
    expect(
      document.querySelector('[data-slot="responsive-picker-popover"]')
    ).not.toBeNull();
    expect(
      screen
        .getByRole("option", { name: /Mixing/ })
        .getAttribute("aria-selected")
    ).toBe("true");
    onOpenChange.mockClear();

    await act(async () => {
      fireEvent.click(screen.getByRole("option", { name: /Mastering/ }));
    });
    expect(onSelect).toHaveBeenCalledWith("mastering");
    expect(onOpenChange).toHaveBeenCalledTimes(1);
    expect(onOpenChange).toHaveBeenCalledWith(false);
    await waitFor(() =>
      expect(
        document.querySelector('[data-slot="responsive-picker-popover"]')
      ).toBeNull()
    );
  });

  it("supports search filtering, empty state, create, clear, and showClear={false}", async () => {
    const onCreate = mock<(query: string) => void>();
    const onClear = mock<() => void>();
    const { rerender } = render(
      <ResponsivePicker
        title="Labels"
        options={OPTIONS}
        searchable
        searchPlaceholder="Filter labels…"
        emptyLabel="No matches."
        onCreate={onCreate}
        onClear={onClear}
        clearLabel="Remove label"
        trigger={<button type="button">Labels</button>}
      />,
      { wrapper: MotionProvider }
    );

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Labels" }));
    });
    await act(async () => {
      fireEvent.change(screen.getByPlaceholderText("Filter labels…"), {
        target: { value: "Ambient" },
      });
    });
    expect(screen.queryByRole("option", { name: /Mixing/ })).toBeNull();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /Create “Ambient”/ }));
    });
    expect(onCreate).toHaveBeenCalledWith("Ambient");

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Labels" }));
    });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Remove label" }));
    });
    expect(onClear).toHaveBeenCalledTimes(1);

    rerender(
      <ResponsivePicker
        title="Labels"
        options={OPTIONS}
        searchable
        emptyLabel="No matches."
        showClear={false}
        onClear={onClear}
        clearLabel="Remove label"
        trigger={<button type="button">Labels</button>}
      />
    );
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Labels" }));
    });
    expect(screen.queryByRole("button", { name: "Remove label" })).toBeNull();
    await act(async () => {
      fireEvent.change(
        screen.getByRole("textbox", { name: "Filter options" }),
        {
          target: { value: "zzz" },
        }
      );
    });
    expect(screen.getByText("No matches.")).toBeTruthy();
  });

  it("navigates enabled listbox options with ArrowDown/ArrowUp/Home/End and auto-closes custom items", async () => {
    const onOpenChange = mock<(open: boolean) => void>();
    render(
      <ResponsivePicker
        title="Nav"
        onOpenChange={onOpenChange}
        trigger={<button type="button">Nav</button>}
      >
        <ResponsivePickerContent title="Nav">
          <ResponsivePickerList>
            <ResponsivePickerItem>Alpha</ResponsivePickerItem>
            <ResponsivePickerItem disabled>Disabled</ResponsivePickerItem>
            <ResponsivePickerItem>Beta</ResponsivePickerItem>
            <ResponsivePickerItem>Gamma</ResponsivePickerItem>
          </ResponsivePickerList>
        </ResponsivePickerContent>
      </ResponsivePicker>,
      { wrapper: MotionProvider }
    );

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Nav" }));
    });
    const list = screen.getByRole("listbox");
    const alpha = screen.getByRole("option", { name: "Alpha" });
    const beta = screen.getByRole("option", { name: "Beta" });
    const gamma = screen.getByRole("option", { name: "Gamma" });

    alpha.focus();
    fireEvent.keyDown(alpha, { key: "ArrowDown" });
    expect(document.activeElement).toBe(beta);
    fireEvent.keyDown(beta, { key: "End" });
    expect(document.activeElement).toBe(gamma);
    fireEvent.keyDown(gamma, { key: "ArrowUp" });
    expect(document.activeElement).toBe(beta);
    fireEvent.keyDown(list, { key: "Home" });
    expect(document.activeElement).toBe(alpha);

    await act(async () => {
      fireEvent.click(alpha);
    });
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("opens a bottom Sheet on mobile without auto-focusing search and supports compound composition", async () => {
    setViewportWidth(390);
    const onSelect = mock<(value: string) => void>();
    render(
      <ResponsivePicker
        title="Track priority"
        description="Choose priority level"
        options={OPTIONS}
        searchable
        searchPlaceholder="Search priority…"
        onSelect={onSelect}
        trigger={<button type="button">Priority</button>}
      />,
      { wrapper: MotionProvider }
    );

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Priority" }));
    });
    const sheet = document.querySelector<HTMLElement>(
      '[data-slot="responsive-picker-sheet"]'
    );
    expect(sheet?.getAttribute("data-side")).toBe("bottom");
    expect(document.activeElement).not.toBe(
      screen.getByPlaceholderText("Search priority…")
    );

    await act(async () => {
      fireEvent.click(screen.getByRole("option", { name: /Mixing/ }));
    });
    expect(onSelect).toHaveBeenCalledWith("mixing");

    cleanup();
    render(
      <ResponsivePicker>
        <ResponsivePickerTrigger asChild>
          <button type="button">Open custom</button>
        </ResponsivePickerTrigger>
        <ResponsivePickerContent title="Custom picker">
          <ResponsivePickerSearch placeholder="Type…" />
          <ResponsivePickerList>
            <ResponsivePickerItem selected>First</ResponsivePickerItem>
            <ResponsivePickerItem>Second</ResponsivePickerItem>
          </ResponsivePickerList>
        </ResponsivePickerContent>
      </ResponsivePicker>,
      { wrapper: MotionProvider }
    );
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Open custom" }));
    });
    expect(
      document.querySelector('[data-slot="responsive-picker-sheet"]')
    ).not.toBeNull();
    expect(
      screen
        .getByRole("option", { name: "First" })
        .getAttribute("aria-selected")
    ).toBe("true");
  });

  it("bridges ArrowDown/ArrowUp from search to list and prefers matching options over create on Enter", async () => {
    const onSelect = mock<(value: string) => void>();
    const onCreate = mock<(query: string) => void>();

    render(
      <ResponsivePicker
        title="Status"
        options={OPTIONS}
        searchable
        searchPlaceholder="Search…"
        onSelect={onSelect}
        onCreate={onCreate}
        trigger={<button type="button">Pick</button>}
      />,
      { wrapper: MotionProvider }
    );

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Pick" }));
    });
    const input = screen.getByPlaceholderText("Search…");
    input.focus();

    fireEvent.keyDown(input, { key: "ArrowDown" });
    expect(document.activeElement).toBe(
      screen.getByRole("option", { name: /Mixing/ })
    );

    input.focus();
    fireEvent.change(input, { target: { value: "Mix" } });
    fireEvent.keyDown(input, { key: "Enter" });

    expect(onSelect).toHaveBeenCalledWith("mixing");
    expect(onCreate).not.toHaveBeenCalled();

    // When no option matches, Enter still creates the new value.
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Pick" }));
    });
    const input2 = screen.getByPlaceholderText("Search…");
    fireEvent.change(input2, { target: { value: "Ambient" } });
    fireEvent.keyDown(input2, { key: "Enter" });
    expect(onCreate).toHaveBeenCalledWith("Ambient");
  });
});
