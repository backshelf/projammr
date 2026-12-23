import {
  CommandBar,
  CommandHint,
  type CommandBarPrompt,
} from "@workspace/ui/components/command-bar";
import type { KeymapState } from "@workspace/ui/lib/keymap";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, mock } from "bun:test";

afterEach(cleanup);

const REST: KeymapState = {
  scope: ["global"],
  pending: [],
  count: null,
  candidates: [],
  conflicts: [],
};

const COMMANDS = [
  { id: "renders", keys: ["j", "k"], label: "Renders" },
  { id: "tracks", keys: ["shift+j", "shift+k"], label: "Tracks" },
  { id: "file", keys: ["Enter"], label: "File" },
];

function prompt(overrides: Partial<CommandBarPrompt> = {}): CommandBarPrompt {
  return {
    open: true,
    value: "",
    onChange: mock(),
    onSubmit: mock(),
    onClose: mock(),
    suggestions: [],
    placeholder: "merge, rename",
    ...overrides,
  };
}

describe("CommandBar", () => {
  it("renders command hints, omits keyless commands, and reflects pending chords/counts and mode visibility", () => {
    const { container, rerender } = render(
      <CommandBar
        state={REST}
        commands={[...COMMANDS, { id: "gone", keys: [], label: "Gone" }]}
        position="bottom"
        mode="always"
      />
    );
    expect(screen.getAllByRole("listitem").map((el) => el.textContent)).toEqual(
      ["j kRenders", "J KTracks", "↵File"]
    );
    expect(screen.queryByText("Gone")).toBeNull();
    expect(
      render(<CommandHint keys={[]} label="Undo" />).container.firstChild
    ).toBeNull();

    rerender(
      <CommandBar
        state={REST}
        commands={COMMANDS}
        position="bottom"
        mode="pending"
      />
    );
    expect(container.firstChild).toBeNull();

    rerender(
      <CommandBar
        state={{
          ...REST,
          pending: ["g"],
          count: 3,
          candidates: [{ id: "top", keys: ["g g"], label: "First render" }],
        }}
        commands={COMMANDS}
        position="bottom"
        mode="pending"
      >
        <CommandHint keys={["?"]} label="Keys" />
      </CommandBar>
    );
    expect(screen.getByText("3g")).toBeTruthy();
    expect(screen.getByText("First render")).toBeTruthy();
    expect(screen.getByText("Keys")).toBeTruthy();
    expect(screen.queryByText("Renders")).toBeNull();
  });

  it("opens prompt in place of bar, focuses combobox, and tracks typed input", () => {
    const onChange = mock();
    const { rerender } = render(
      <CommandBar
        state={REST}
        commands={COMMANDS}
        position="bottom"
        mode="always"
        prompt={prompt({ open: false, onChange })}
      />
    );
    expect(screen.queryByRole("combobox")).toBeNull();

    rerender(
      <CommandBar
        state={REST}
        commands={COMMANDS}
        position="bottom"
        mode="pending"
        prompt={prompt({ open: true, onChange })}
      />
    );
    const field = screen.getByRole("combobox", { name: "merge, rename" });
    expect(document.activeElement).toBe(field);
    expect(screen.queryByText("Renders")).toBeNull();

    fireEvent.change(field, { target: { value: "mer" } });
    expect(onChange).toHaveBeenCalledWith("mer");
  });

  it("navigates suggestions with ARIA activedescendant and runs chosen suggestion on Enter or pointer", () => {
    const items = [
      { id: "merge", label: "merge", run: mock() },
      { id: "rename", label: "rename", hint: "Track", run: mock() },
    ];
    const onClose = mock();
    const onSubmit = mock();
    const onChange = mock();
    render(
      <CommandBar
        state={REST}
        commands={COMMANDS}
        position="bottom"
        mode="always"
        prompt={prompt({ suggestions: items, onClose, onSubmit, onChange })}
      />
    );

    const field = screen.getByRole("combobox");
    const options = screen.getAllByRole("option");
    expect(field.getAttribute("aria-expanded")).toBe("true");
    expect(field.getAttribute("aria-activedescendant")).toBe(
      options[0]?.id ?? null
    );
    expect(options[0]?.getAttribute("aria-selected")).toBe("true");

    fireEvent.keyDown(field, { key: "Tab" });
    expect(onChange).toHaveBeenCalledWith("merge");

    fireEvent.keyDown(field, { key: "ArrowDown" });
    fireEvent.keyDown(field, { key: "Enter" });
    expect(items[1]?.run).toHaveBeenCalledTimes(1);
    expect(items[0]?.run).not.toHaveBeenCalled();
    expect(onSubmit).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalledTimes(1);

    fireEvent.pointerDown(screen.getByRole("option", { name: /merge/ }));
    expect(items[0]?.run).toHaveBeenCalledTimes(1);
  });

  it("submits raw text on Enter when empty suggestions, ignores Enter without onSubmit, and closes on Escape", () => {
    const onSubmit = mock();
    const onClose = mock();
    const { rerender } = render(
      <CommandBar
        state={REST}
        commands={COMMANDS}
        position="bottom"
        mode="always"
        prompt={prompt({ value: "rename Night Bus", onSubmit, onClose })}
      />
    );

    fireEvent.keyDown(screen.getByRole("combobox"), { key: "Enter" });
    expect(onSubmit).toHaveBeenCalledWith("rename Night Bus");
    expect(onClose).toHaveBeenCalledTimes(1);

    onClose.mockClear();
    rerender(
      <CommandBar
        state={REST}
        commands={COMMANDS}
        position="bottom"
        mode="always"
        prompt={prompt({ onSubmit: undefined, onClose })}
      />
    );
    fireEvent.keyDown(screen.getByRole("combobox"), { key: "Enter" });
    expect(onClose).not.toHaveBeenCalled();

    fireEvent.keyDown(screen.getByRole("combobox"), { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("applies hidden md:flex so the bar is hidden below the md breakpoint before hydration", () => {
    const { container } = render(
      <CommandBar
        state={REST}
        commands={COMMANDS}
        position="bottom"
        mode="always"
      />
    );
    const bar = container.querySelector('[data-slot="command-bar"]');
    expect(bar?.className).toContain("hidden");
    expect(bar?.className).toContain("md:flex");
  });
});
