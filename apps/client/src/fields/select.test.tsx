import { fieldKind } from "@/fields";
import { matchSeed } from "@/fields/scalar";
import { selectOptions } from "@/fields/select-fixture";
import type { FieldConfig, FieldValue } from "@/fields/types";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MotionProvider } from "@workspace/ui/components/motion-provider";
import { afterEach, describe, expect, it, mock } from "bun:test";

afterEach(cleanup);

const config: FieldConfig = {
  options: selectOptions("Idea", "Demo", "Final Mix"),
};

const byId: FieldConfig = {
  options: [
    // eslint-disable-next-line no-restricted-syntax -- an option's colour is user data the server stores as `#rrggbb`
    { value: "a1", label: "Dark", colour: "#5b4b8a" },
    { value: "b2", label: "Mellow" },
  ],
};

const pick = (label: string) => {
  const item = screen.getByRole("option", { name: label });
  fireEvent.pointerDown(item);
  fireEvent.click(item);
};

const renderEditor = (value: FieldValue, seed?: string) => {
  const Editor = fieldKind("select").Editor!;
  const onCommit = mock();
  const onCancel = mock();
  render(
    <Editor
      value={value}
      config={config}
      seed={seed}
      onCommit={onCommit}
      onCancel={onCancel}
    />,
    { wrapper: MotionProvider }
  );
  return { onCommit, onCancel };
};

describe("select editor", () => {
  it("commits picked option ids/values without cancelling and displays fallback for removed options", () => {
    const Editor = fieldKind("select").Editor!;
    const onCommit = mock();
    const onCancel = mock();
    render(
      <Editor
        value="b2"
        config={byId}
        onCommit={onCommit}
        onCancel={onCancel}
      />,
      { wrapper: MotionProvider }
    );
    pick("Dark");
    expect(onCommit).toHaveBeenCalledWith("a1");
    expect(onCancel).not.toHaveBeenCalled();

    cleanup();
    const Display = fieldKind("select").Display!;
    render(<Display value="gone9" config={byId} />);
    expect(screen.getByText("gone9").getAttribute("title")).toBe(
      "Not one of the options any more"
    );
  });

  it("cancels on Escape or outside click without committing", () => {
    const esc = renderEditor("Demo");
    fireEvent.keyDown(screen.getAllByRole("option")[0]!, { key: "Escape" });
    expect(esc.onCancel).toHaveBeenCalledTimes(1);
    expect(esc.onCommit).not.toHaveBeenCalled();

    cleanup();
    const outside = renderEditor("Demo");
    fireEvent.pointerDown(document.body);
    fireEvent.mouseDown(document.body);
    fireEvent.click(document.body);
    expect(outside.onCancel).toHaveBeenCalledTimes(1);
    expect(outside.onCommit).not.toHaveBeenCalled();
  });

  it("preselects from keyboard seed, commits on Enter, and stops grid keydown propagation", () => {
    const { onCommit, onCancel } = renderEditor("Demo", "d");
    const option = screen.getByRole("option", { name: "Demo" });
    expect(option.getAttribute("aria-selected")).toBe("true");
    fireEvent.keyDown(option, { key: "Enter" });
    fireEvent.keyUp(option, { key: "Enter" });
    expect(onCommit).toHaveBeenCalledWith("Demo");
    expect(onCancel).not.toHaveBeenCalled();

    cleanup();
    const Editor = fieldKind("select").Editor!;
    const reached = mock();
    render(
      <div onKeyDown={reached}>
        <Editor
          value="Demo"
          config={config}
          onCommit={mock()}
          onCancel={mock()}
        />
      </div>,
      { wrapper: MotionProvider }
    );
    fireEvent.keyDown(screen.getAllByRole("option")[0]!, { key: "ArrowLeft" });
    expect(reached).not.toHaveBeenCalled();
  });

  it("matchSeed prefers exact matches over earlier prefix matches", () => {
    const same = (option: string) => option;
    expect(matchSeed("demo", ["Demo 2", "Demo"], same)).toBe("Demo");
    expect(matchSeed("d", ["Draft", "Demo"], same)).toBe("Draft");
    expect(matchSeed("", ["Demo"], same)).toBeUndefined();
  });
});
