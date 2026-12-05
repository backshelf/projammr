import {
  cleanup,
  createEvent,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, describe, expect, it, mock } from "bun:test";
import { useFileDrop } from "./use-file-drop";

afterEach(cleanup);

function DropTarget({ onFiles }: { onFiles: (files: File[]) => void }) {
  const { dragging, rootProps, inputProps } = useFileDrop({ onFiles });
  return (
    <div data-testid="drop-root" {...rootProps}>
      <span data-testid="drop-child">{dragging ? "Drop here" : "Idle"}</span>
      <input {...inputProps} />
    </div>
  );
}

function dispatchDragLeave(target: HTMLElement, relatedTarget: Node | null) {
  const event = createEvent.dragLeave(target);
  Object.defineProperty(event, "relatedTarget", { value: relatedTarget });
  fireEvent(target, event);
}

describe("useFileDrop", () => {
  it("ignores dragleave events targeting descendants so dragging does not flicker", () => {
    const onFiles = mock<(files: File[]) => void>();
    render(<DropTarget onFiles={onFiles} />);

    const root = screen.getByTestId("drop-root");
    const child = screen.getByTestId("drop-child");

    fireEvent.dragOver(root);
    expect(root.hasAttribute("data-drag")).toBe(true);

    // Moving pointer into a child element dispatches dragleave with relatedTarget = child.
    dispatchDragLeave(root, child);
    expect(root.hasAttribute("data-drag")).toBe(true);

    // Leaving the drop zone entirely clears dragging state.
    dispatchDragLeave(root, document.body);
    expect(root.hasAttribute("data-drag")).toBe(false);
  });
});
